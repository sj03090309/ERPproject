package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Narrow release runner: only the three reviewed, additive migrations. It
// snapshots affected application data/definitions, never Auth secrets or files.
func releaseSchema(phase, configPath string) error {
	if phase != "release-test-check" && phase != "release-prod-check" && phase != "release-test" && phase != "release-prod" && phase != "release-prod-gateway" {
		return errors.New("unknown release phase")
	}
	values, err := readCredentials(configPath)
	if err != nil {
		return err
	}
	if err := useProdRef(values); err != nil {
		return err
	}
	root, err := filepath.Abs(filepath.Dir(configPath))
	if err != nil {
		return err
	}
	target, ref, region := "ERP_TEST_DATABASE_URL", testRef, "ap-northeast-1"
	if strings.Contains(phase, "prod") {
		target, ref, region = "ERP_PROD_DATABASE_URL", prodRef, "ap-northeast-2"
	}
	address, err := checkedURL(values[target], ref, region, filepath.Join(root, "services/security-gateway/certs/supabase-prod-ca-2021.crt"))
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	defer cancel()
	conn, err := pgx.Connect(ctx, address)
	if err != nil {
		return errors.New("release database connection failed")
	}
	defer conn.Close(context.Background())
	var columns []string
	rows, err := conn.Query(ctx, "select column_name from information_schema.columns where table_schema='supabase_migrations' and table_name='schema_migrations' order by ordinal_position")
	if err != nil {
		return err
	}
	for rows.Next() {
		var name string
		if err = rows.Scan(&name); err != nil {
			return err
		}
		columns = append(columns, name)
	}
	rows.Close()
	if rows.Err() != nil {
		return rows.Err()
	}
	var users, companies, history int
	var latest string
	var setRole bool
	if err = conn.QueryRow(ctx, "select (select count(*) from auth.users),(select count(*) from public.companies),pg_has_role('napum_gateway_login','napum_gateway','SET')").Scan(&users, &companies, &setRole); err != nil {
		return err
	}
	if len(columns) > 0 {
		if err = conn.QueryRow(ctx, "select count(*),coalesce(max(version),'') from supabase_migrations.schema_migrations").Scan(&history, &latest); err != nil {
			return err
		}
	}
	fmt.Printf("Release preflight %s: auth users=%d, companies=%d, history=%d, latest=%s, gateway SET=%t; history columns=%v\n", ref, users, companies, history, latest, setRole, columns)
	var ready bool
	if err = conn.QueryRow(ctx, "select to_regprocedure('public.platform_admin_active_incidents()') is not null and to_regprocedure('public.platform_heartbeat()') is not null").Scan(&ready); err != nil {
		return err
	}
	if strings.HasSuffix(phase, "-check") {
		return nil
	}
	if !ready {
		return errors.New("baseline migration functions missing")
	}
	if ref == prodRef && (users != 1 || companies != 0) {
		return errors.New("production admin-only baseline changed; review new customer data before release")
	}
	if phase == "release-prod-gateway" {
		// Repair the existing narrow membership before deploying the compatible
		// gateway. This does not grant table access or alter either role's powers.
		change, err := conn.Begin(ctx)
		if err != nil {
			return err
		}
		defer change.Rollback(context.Background())
		var safe bool
		if err = change.QueryRow(ctx, `select not rolsuper and not rolcreatedb and not rolcreaterole and not rolbypassrls
		  and pg_has_role('napum_gateway_login','napum_gateway','MEMBER')
		  and not has_table_privilege('napum_gateway','public.users','SELECT')
		  from pg_roles where rolname='napum_gateway_login'`).Scan(&safe); err != nil || !safe {
			return errors.New("existing gateway role is not the expected least-privilege login")
		}
		if _, err = change.Exec(ctx, "grant napum_gateway to napum_gateway_login with inherit true, set true"); err != nil {
			return err
		}
		if err = change.QueryRow(ctx, `select pg_has_role('napum_gateway_login','napum_gateway','SET')
		  and not has_table_privilege('napum_gateway_login','public.users','SELECT')`).Scan(&safe); err != nil || !safe {
			return errors.New("gateway membership verification failed")
		}
		if err = change.Commit(ctx); err != nil {
			return err
		}
		fmt.Println("Production gateway SET membership repaired; direct customer-table access remains denied. No application data changed.")
		return nil
	}
	var releaseVersions int
	if len(columns) > 0 {
		if err = conn.QueryRow(ctx, "select count(*) from supabase_migrations.schema_migrations where version in ('0059','0060','0061')").Scan(&releaseVersions); err != nil {
			return err
		}
	}
	if releaseVersions == 3 {
		fmt.Println("Release already applied; no writes made.")
		return verifyRelease(ctx, conn)
	}
	if releaseVersions != 0 || (ref == prodRef && (history != 58 || latest != "0058")) {
		return errors.New("unexpected migration history; refusing to reconcile automatically")
	}
	if ref == testRef && (history != 47 || latest != "20260918062137") {
		return errors.New("test migration baseline changed")
	}

	// A read-only repeatable snapshot captures the prior functions and application
	// rows. Storage objects, Auth credentials, MFA and Vault secrets are untouched.
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	backup := map[string]json.RawMessage{}
	tables, err := tx.Query(ctx, "select schemaname,tablename from pg_tables where schemaname in ('public','app') order by 1,2")
	if err != nil {
		return err
	}
	var names [][2]string
	for tables.Next() {
		var schema, name string
		if err = tables.Scan(&schema, &name); err != nil {
			return err
		}
		names = append(names, [2]string{schema, name})
	}
	tables.Close()
	if tables.Err() != nil {
		return tables.Err()
	}
	for _, name := range names {
		var data []byte
		if err = tx.QueryRow(ctx, "select coalesce(jsonb_agg(to_jsonb(t)),'[]'::jsonb) from "+pgx.Identifier{name[0], name[1]}.Sanitize()+" t").Scan(&data); err != nil {
			return err
		}
		backup[name[0]+"."+name[1]] = data
	}
	var definitions []byte
	if err = tx.QueryRow(ctx, `select coalesce(jsonb_agg(jsonb_build_object('signature',p.oid::regprocedure::text,'definition',pg_get_functiondef(p.oid),'acl',p.proacl::text)),'[]')
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('app','public') and p.prokind='f'
      and (p.proname like 'platform_%' or p.proname in ('security_session','current_company_id','require_platform_admin','secure_workspace'))`).Scan(&definitions); err != nil {
		return err
	}
	backup["_function_definitions"] = definitions
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	raw, err := json.Marshal(backup)
	if err != nil {
		return err
	}
	folder := filepath.Join(root, ".napum-local", "backups", time.Now().UTC().Format("20060102T150405Z")+"-"+ref)
	if err = os.MkdirAll(folder, 0700); err != nil {
		return err
	}
	file := filepath.Join(folder, "application-pre-release.json")
	if err = os.WriteFile(file, raw, 0600); err != nil {
		return err
	}
	verified, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var decoded map[string]json.RawMessage
	if json.Unmarshal(verified, &decoded) != nil || len(decoded) != len(backup) || sha256.Sum256(verified) != sha256.Sum256(raw) {
		return errors.New("backup verification failed")
	}
	fmt.Printf("Verified private application snapshot: %d tables, %d bytes; %s\n", len(names), len(raw), folder)

	migrationFiles := []string{"0059_incident_session_control.sql", "0060_incident_validation_and_metrics.sql", "0061_bounded_workspace_snapshot.sql"}
	change, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer change.Rollback(context.Background())
	if _, err = change.Exec(ctx, "select pg_advisory_xact_lock(70610923); set local lock_timeout='5s'; set local statement_timeout='60s'"); err != nil {
		return err
	}
	// The old test project may have SQL-editor migrations but no CLI history.
	// We do not fabricate historical entries; production retains its full history.
	for _, name := range migrationFiles {
		raw, err := os.ReadFile(filepath.Join(root, "supabase/migrations", name))
		if err != nil {
			return err
		}
		sql := strings.Replace(string(raw), "begin;", "", 1)
		end := strings.LastIndex(sql, "commit;")
		if end < 0 {
			return errors.New("migration has no transaction terminator")
		}
		sql = sql[:end] + sql[end+len("commit;"):]
		if _, err = change.Exec(ctx, sql); err != nil {
			return err
		}
		if len(columns) > 0 {
			if _, err = change.Exec(ctx, "insert into supabase_migrations.schema_migrations(version,name,statements) values($1,$2,$3)", name[:4], strings.TrimSuffix(name[5:], ".sql"), []string{sql}); err != nil {
				return err
			}
		}
	}
	if err = verifyRelease(ctx, change); err != nil {
		return err
	}
	if err = change.Commit(ctx); err != nil {
		return err
	}
	fmt.Println("Migrations 0059–0061 committed together; no customer/Auth/Storage records deleted.")
	return nil
}

type releaseQuery interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

func verifyRelease(ctx context.Context, query releaseQuery) error {
	var ready, setRole, rawAccess, publicRPC bool
	err := query.QueryRow(ctx, `select to_regprocedure('public.platform_admin_block_user_sessions(uuid,text,text,boolean)') is not null
    and to_regprocedure('public.platform_admin_incident_history(uuid,text)') is not null,
    pg_has_role('napum_gateway_login','napum_gateway','SET'),
    has_table_privilege('napum_gateway_login','public.users','SELECT'),
    has_function_privilege('anon','public.platform_admin_block_user_sessions(uuid,text,text,boolean)','EXECUTE')`).Scan(&ready, &setRole, &rawAccess, &publicRPC)
	if err != nil {
		return err
	}
	if !ready || !setRole || rawAccess || publicRPC {
		return errors.New("release privilege verification failed")
	}
	fmt.Println("Release privilege check passed: session/history RPCs installed, role switch allowed, raw tables and anonymous actions denied.")
	return nil
}
