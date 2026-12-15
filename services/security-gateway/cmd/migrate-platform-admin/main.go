// One-off, selective migration from the former ERP test project to ERPmain.
// It intentionally does not copy tenant users, tenant data, sessions, or MFA
// factors. Supabase Auth may encrypt TOTP secrets with a project-specific key;
// the operator must enroll MFA in the new project and verify AAL2 before cutover.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const testRef = "mjawogjncaxksgjrxput"

// 운영 프로젝트 ref 는 저장소에 두지 않는다. 자격 증명 파일의 NAPUM_PROD_SUPABASE_REF 로 채운다(useProdRef).
// 시험에서는 아래 자리표시 값이 그대로 쓰인다.
var prodRef = "aaaaaaaaaaaaaaaaaaaa"

func useProdRef(values map[string]string) error {
	ref := values["NAPUM_PROD_SUPABASE_REF"]
	if len(ref) != 20 || strings.Trim(ref, "abcdefghijklmnopqrstuvwxyz0123456789") != "" {
		return errors.New("NAPUM_PROD_SUPABASE_REF (20 characters) is missing in the credentials file")
	}
	prodRef = ref
	return nil
}

type database struct {
	conn *pgx.Conn
}

type column struct {
	name       string
	dataType   string
	generated  string
	identity   string
	identityBy string
}

func main() {
	phase := flag.String("phase", "", "inspect, inspect-prod, schema-dry-run, schema-apply, copy-admin, repair-test-gateway, prepare-prod, or verify-admin-rpc")
	config := flag.String("config", "../../.env.migration.local", "local-only credential file")
	flag.Parse()
	if strings.HasPrefix(*phase, "release-") {
		if err := releaseSchema(*phase, *config); err != nil {
			fmt.Fprintln(os.Stderr, "Release stopped:", safeError(err))
			os.Exit(1)
		}
		return
	}
	if *phase != "inspect" && *phase != "inspect-prod" && *phase != "schema-dry-run" && *phase != "schema-apply" && *phase != "copy-admin" && *phase != "repair-test-gateway" && *phase != "prepare-prod" && *phase != "verify-admin-rpc" && *phase != "test-mfa-check" && *phase != "test-mfa-apply" {
		fmt.Fprintln(os.Stderr, "Specify a supported migration phase (including test-mfa-check or test-mfa-apply).")
		os.Exit(2)
	}
	if err := run(*phase, *config); err != nil {
		fmt.Fprintln(os.Stderr, "Migration stopped:", safeError(err))
		os.Exit(1)
	}
}

func run(phase, configPath string) error {
	values, err := readCredentials(configPath)
	if err != nil {
		return err
	}
	if err := useProdRef(values); err != nil {
		return err
	}
	root, err := filepath.Abs(filepath.Join(filepath.Dir(configPath), "services/security-gateway/certs/supabase-prod-ca-2021.crt"))
	if err != nil {
		return errors.New("could not locate TLS certificate")
	}
	testURL, err := checkedURL(values["ERP_TEST_DATABASE_URL"], testRef, "ap-northeast-1", root)
	if err != nil {
		return fmt.Errorf("test URL: %w", err)
	}
	prodURL, err := checkedURL(values["ERP_PROD_DATABASE_URL"], prodRef, "ap-northeast-2", root)
	if err != nil {
		return fmt.Errorf("production URL: %w", err)
	}
	timeout := 2 * time.Minute
	if phase == "schema-apply" {
		timeout = 15 * time.Minute
	} else if phase == "prepare-prod" {
		timeout = 5 * time.Minute
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	if phase == "test-mfa-check" || phase == "test-mfa-apply" {
		test, err := pgx.Connect(ctx, testURL)
		if err != nil {
			return fmt.Errorf("test DB: %s", connectCause(err))
		}
		defer test.Close(context.Background())
		prod, err := pgx.Connect(ctx, prodURL)
		if err != nil {
			return fmt.Errorf("ERPmain DB: %s", connectCause(err))
		}
		defer prod.Close(context.Background())
		return testMfaPhase(ctx, test, prod, filepath.Dir(configPath), phase)
	}
	if phase == "inspect-prod" || phase == "schema-dry-run" || phase == "schema-apply" || phase == "prepare-prod" || phase == "verify-admin-rpc" {
		prod, err := pgx.Connect(ctx, prodURL)
		if err != nil {
			return fmt.Errorf("ERPmain DB: %s", connectCause(err))
		}
		defer prod.Close(context.Background())
		if phase == "schema-dry-run" || phase == "schema-apply" {
			return schemaPush(ctx, prod, prodURL, values["ERP_PROD_DATABASE_URL"], filepath.Dir(configPath), phase == "schema-apply")
		}
		if phase == "prepare-prod" {
			return prepareProduction(ctx, prod, prodURL, root, values["ERP_PROD_PUBLISHABLE_KEY"], filepath.Dir(configPath))
		}
		if phase == "verify-admin-rpc" {
			return verifyAdminRPC(ctx, prod)
		}
		return inspectProduction(ctx, prod)
	}
	if phase == "repair-test-gateway" {
		test, err := pgx.Connect(ctx, testURL)
		if err != nil {
			return fmt.Errorf("test DB: %s", connectCause(err))
		}
		defer test.Close(context.Background())
		return repairGatewayRole(ctx, test)
	}
	test, testErr := pgx.Connect(ctx, testURL)
	prod, prodErr := pgx.Connect(ctx, prodURL)
	if test != nil {
		defer test.Close(context.Background())
	}
	if prod != nil {
		defer prod.Close(context.Background())
	}
	if testErr != nil || prodErr != nil {
		var failures []error
		if testErr != nil {
			failures = append(failures, fmt.Errorf("test DB: %s", connectCause(testErr)))
		}
		if prodErr != nil {
			failures = append(failures, fmt.Errorf("ERPmain DB: %s", connectCause(prodErr)))
		}
		return errors.Join(failures...)
	}
	source := database{conn: test}
	target := database{conn: prod}
	if phase == "inspect" {
		return inspect(ctx, source, target)
	}
	return copyAdmin(ctx, source, target)
}

func readCredentials(path string) (map[string]string, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return nil, errors.New("credential file is missing")
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return nil, errors.New("credential file must be a regular file readable only by its owner (chmod 600)")
	}
	file, err := os.Open(path)
	if err != nil {
		return nil, errors.New("credential file cannot be opened")
	}
	defer file.Close()
	values := make(map[string]string)
	scan := bufio.NewScanner(file)
	for scan.Scan() {
		line := strings.TrimSpace(scan.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		key, value, ok := strings.Cut(line, "=")
		if !ok {
			return nil, errors.New("credential file has an invalid line")
		}
		values[strings.TrimSpace(key)] = strings.TrimSpace(value)
	}
	if scan.Err() != nil {
		return nil, errors.New("credential file cannot be read")
	}
	return values, nil
}

func checkedURL(raw, ref, region, cert string) (string, error) {
	if raw == "" || strings.Contains(raw, "[YOUR-PASSWORD]") {
		return "", errors.New("database connection string is missing")
	}
	// The local-only file accepts either the complete Connect URI or just the
	// database password. The latter avoids asking an operator to percent-encode
	// punctuation in a password copied from the Supabase dashboard.
	if !strings.Contains(raw, "://") {
		raw = (&url.URL{
			Scheme: "postgresql",
			User:   url.UserPassword("postgres."+ref, raw),
			Host:   "aws-0-" + region + ".pooler.supabase.com:5432",
			Path:   "/postgres",
		}).String()
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "postgres" && u.Scheme != "postgresql") || u.User == nil {
		return "", errors.New("invalid PostgreSQL connection string")
	}
	password, ok := u.User.Password()
	if !ok || password == "" || u.User.Username() != "postgres."+ref || u.Path != "/postgres" || u.Port() != "5432" {
		return "", errors.New("connection string does not match the expected project, user, port, and database")
	}
	if u.Hostname() != "aws-0-"+region+".pooler.supabase.com" {
		return "", errors.New("connection string does not match the expected Session pooler host")
	}
	q := u.Query()
	q.Set("sslmode", "verify-full")
	q.Set("sslrootcert", cert)
	u.RawQuery = q.Encode()
	return u.String(), nil
}

func inspect(ctx context.Context, source, target database) error {
	var testUsers, testAdmins, verifiedFactors, testTenantUsers, testCompanies, testObjects int
	if err := source.conn.QueryRow(ctx, "select count(*) from auth.users").Scan(&testUsers); err != nil {
		return err
	}
	if err := source.conn.QueryRow(ctx, "select count(*) from app.platform_admins").Scan(&testAdmins); err != nil {
		return err
	}
	if err := source.conn.QueryRow(ctx, "select count(*) from auth.mfa_factors f join app.platform_admins a on a.user_id=f.user_id where f.status='verified'").Scan(&verifiedFactors); err != nil {
		return err
	}
	if err := source.conn.QueryRow(ctx, "select (select count(*) from public.users), (select count(*) from public.companies), (select count(*) from storage.objects)").Scan(&testTenantUsers, &testCompanies, &testObjects); err != nil {
		return err
	}
	var sourceID, sourceEmail, sourcePassword, targetID, targetEmail, targetPassword string
	query := `select a.user_id::text, u.email, u.encrypted_password
		from app.platform_admins a join auth.users u on u.id=a.user_id where a.is_active`
	if err := source.conn.QueryRow(ctx, query).Scan(&sourceID, &sourceEmail, &sourcePassword); err != nil {
		return err
	}
	if err := target.conn.QueryRow(ctx, query).Scan(&targetID, &targetEmail, &targetPassword); err != nil {
		return err
	}
	fmt.Printf("Test DB: %d Auth users, %d platform admins, %d verified admin MFA factors; %d tenant users, %d companies, %d Storage objects.\n", testUsers, testAdmins, verifiedFactors, testTenantUsers, testCompanies, testObjects)
	fmt.Printf("Admin ID, email, and password hash identical across projects: %t.\n", sourceID == targetID && sourceEmail == targetEmail && sourcePassword == targetPassword)
	if err := inspectGatewayRole(ctx, source.conn, "Test DB"); err != nil {
		return err
	}
	return inspectProduction(ctx, target.conn)
}

func inspectGatewayRole(ctx context.Context, conn *pgx.Conn, label string) error {
	var exists bool
	if err := conn.QueryRow(ctx, "select exists(select 1 from pg_roles where rolname='napum_gateway_login')").Scan(&exists); err != nil {
		return err
	}
	if !exists {
		fmt.Printf("%s gateway login role: absent.\n", label)
		return nil
	}
	var member, usage, functionExecute bool
	if err := conn.QueryRow(ctx, `select
		pg_has_role('napum_gateway_login','napum_gateway','MEMBER'),
		pg_has_role('napum_gateway_login','napum_gateway','USAGE'),
		has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE')`).Scan(&member, &usage, &functionExecute); err != nil {
		return err
	}
	fmt.Printf("%s gateway login role: member %t, inherited usage %t, secure_workspace execute %t.\n", label, member, usage, functionExecute)
	return nil
}

func repairGatewayRole(ctx context.Context, conn *pgx.Conn) error {
	var safe, member bool
	if err := conn.QueryRow(ctx, `select
		rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb,
		pg_has_role('napum_gateway_login','napum_gateway','MEMBER')
		from pg_roles where rolname='napum_gateway_login'`).Scan(&safe, &member); err != nil || !safe || !member {
		return errors.New("test gateway role does not meet least-privilege repair preconditions")
	}
	if _, err := conn.Exec(ctx, "grant napum_gateway to napum_gateway_login with inherit true, set true"); err != nil {
		return err
	}
	var usage, execute bool
	if err := conn.QueryRow(ctx, `select
		pg_has_role('napum_gateway_login','napum_gateway','USAGE'),
		has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE')`).Scan(&usage, &execute); err != nil || !usage || !execute {
		return errors.New("test gateway role repair did not restore the intended function permission")
	}
	fmt.Println("Test gateway login now inherits only its existing gateway role permissions; secure_workspace is executable.")
	return nil
}

func randomHex(bytesCount int) (string, error) {
	value := make([]byte, bytesCount)
	if _, err := rand.Read(value); err != nil {
		return "", errors.New("secure random generation failed")
	}
	return hex.EncodeToString(value), nil
}

func prepareProduction(ctx context.Context, conn *pgx.Conn, prodURL, rootCert, publishableKey, configDir string) error {
	publishableKey = strings.TrimSpace(publishableKey)
	if !strings.HasPrefix(publishableKey, "sb_publishable_") || len(publishableKey) < 30 || strings.ContainsAny(publishableKey, " \t\r\n") {
		return errors.New("ERPmain publishable key is missing or invalid")
	}
	projectRoot, err := filepath.Abs(configDir)
	if err != nil {
		return errors.New("cannot locate Vercel project root")
	}
	linkBytes, err := os.ReadFile(filepath.Join(projectRoot, ".vercel/project.json"))
	if err != nil {
		return errors.New("Vercel project link is missing")
	}
	var link struct {
		ProjectID   string `json:"projectId"`
		ProjectName string `json:"projectName"`
	}
	if json.Unmarshal(linkBytes, &link) != nil || link.ProjectID != "prj_QtF5TqUO4tqdtpwJqlyraRqWGOtZ" || link.ProjectName != "napum-erp" {
		return errors.New("Vercel project link does not match napum-erp")
	}
	var authUsers, identities, admins, tenantUsers, companies, factors, objects, migrations int
	if err := conn.QueryRow(ctx, `select
		(select count(*) from auth.users), (select count(*) from auth.identities),
		(select count(*) from app.platform_admins where is_active),
		(select count(*) from public.users), (select count(*) from public.companies),
		(select count(*) from auth.mfa_factors), (select count(*) from storage.objects),
		(select count(*) from supabase_migrations.schema_migrations)`).Scan(
		&authUsers, &identities, &admins, &tenantUsers, &companies, &factors, &objects, &migrations); err != nil {
		return err
	}
	if authUsers != 1 || identities != 1 || admins != 1 || tenantUsers != 0 || companies != 0 || factors != 0 || objects != 0 || migrations != 58 {
		return errors.New("ERPmain admin-only preflight failed; no infrastructure changes were made")
	}
	password, err := randomHex(32)
	if err != nil {
		return err
	}
	tx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	var roleExists bool
	if err := tx.QueryRow(ctx, "select exists(select 1 from pg_roles where rolname='napum_gateway_login')").Scan(&roleExists); err != nil {
		return err
	}
	if roleExists {
		var safe bool
		if err := tx.QueryRow(ctx, `select rolcanlogin and not rolsuper and not rolbypassrls and not rolcreaterole and not rolcreatedb from pg_roles where rolname='napum_gateway_login'`).Scan(&safe); err != nil || !safe {
			return errors.New("existing ERPmain gateway role is not least privileged")
		}
	} else if _, err := tx.Exec(ctx, "create role napum_gateway_login login noinherit nosuperuser nocreatedb nocreaterole nobypassrls"); err != nil {
		return err
	}
	// The password is generated as hexadecimal, so interpolating it into this
	// fixed SQL statement cannot introduce SQL syntax or disclose input text.
	if _, err := tx.Exec(ctx, "alter role napum_gateway_login with login password '"+password+"' valid until 'infinity'"); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "grant napum_gateway to napum_gateway_login with inherit true, set true"); err != nil {
		return err
	}
	var vaultCount int
	if err := tx.QueryRow(ctx, "select count(*) from vault.secrets where name='business_verification_hmac_key'").Scan(&vaultCount); err != nil {
		return err
	}
	if vaultCount > 1 {
		return errors.New("ERPmain has duplicate business verification Vault secrets")
	}
	var businessSecret string
	if vaultCount == 0 {
		businessSecret, err = randomHex(48)
		if err != nil {
			return err
		}
		var secretID string
		if err := tx.QueryRow(ctx, "select vault.create_secret($1,'business_verification_hmac_key','Business verification token signing key')::text", businessSecret).Scan(&secretID); err != nil {
			return err
		}
	} else if err := tx.QueryRow(ctx, "select decrypted_secret from vault.decrypted_secrets where name='business_verification_hmac_key'").Scan(&businessSecret); err != nil {
		return errors.New("ERPmain Vault secret cannot be decrypted")
	}
	if len(businessSecret) < 64 {
		return errors.New("ERPmain Vault secret is too short")
	}
	var member, usage, canExecute, canReadUsers bool
	if err := tx.QueryRow(ctx, `select
		pg_has_role('napum_gateway_login','napum_gateway','MEMBER'),
		pg_has_role('napum_gateway_login','napum_gateway','USAGE'),
		has_function_privilege('napum_gateway_login','public.secure_workspace(text,jsonb)','EXECUTE'),
		has_table_privilege('napum_gateway_login','public.users','SELECT')`).Scan(&member, &usage, &canExecute, &canReadUsers); err != nil {
		return err
	}
	if !member || !usage || !canExecute || canReadUsers {
		return errors.New("ERPmain gateway role privileges are unsafe or insufficient")
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	u, err := url.Parse(prodURL)
	if err != nil {
		return errors.New("ERPmain database URL could not be parsed")
	}
	u.User = url.UserPassword("napum_gateway_login."+prodRef, password)
	q := u.Query()
	q.Del("sslrootcert")
	u.RawQuery = q.Encode()
	gatewayURL := u.String()
	q.Set("sslrootcert", rootCert)
	u.RawQuery = q.Encode()
	gatewayConn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		return fmt.Errorf("ERPmain gateway login failed: %s", connectCause(err))
	}
	defer gatewayConn.Close(context.Background())
	var currentUser string
	var canCall bool
	if err := gatewayConn.QueryRow(ctx, "select current_user, has_function_privilege(current_user,'public.secure_workspace(text,jsonb)','EXECUTE')").Scan(&currentUser, &canCall); err != nil || currentUser != "napum_gateway_login" || !canCall {
		return errors.New("ERPmain gateway login verification failed")
	}
	var vaultMatches bool
	if err := conn.QueryRow(ctx, "select decrypted_secret=$1 from vault.decrypted_secrets where name='business_verification_hmac_key'", businessSecret).Scan(&vaultMatches); err != nil || !vaultMatches {
		return errors.New("ERPmain Vault verification failed")
	}
	values := []struct {
		name      string
		value     string
		sensitive bool
	}{
		{"GATEWAY_DATABASE_URL", gatewayURL, true},
		{"BUSINESS_VERIFICATION_SECRET", businessSecret, true},
		{"SUPABASE_URL", "https://" + prodRef + ".supabase.co", false},
		{"NEXT_PUBLIC_SUPABASE_URL", "https://" + prodRef + ".supabase.co", false},
		{"SUPABASE_PUBLISHABLE_KEY", publishableKey, false},
		{"NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", publishableKey, false},
	}
	for _, item := range values {
		args := []string{"env", "add", item.name, "production", "--force", "--yes"}
		if item.sensitive {
			args = append(args, "--sensitive")
		} else {
			args = append(args, "--no-sensitive")
		}
		command := exec.CommandContext(ctx, "vercel", args...)
		command.Dir = projectRoot
		command.Stdin = strings.NewReader(item.value + "\n")
		var output bytes.Buffer
		command.Stdout = &output
		command.Stderr = &output
		if err := command.Run(); err != nil {
			return fmt.Errorf("Vercel production environment update failed for %s; deployment was not started", item.name)
		}
		fmt.Printf("Vercel production setting updated: %s.\n", item.name)
	}
	fmt.Println("ERPmain gateway login and Vault key verified. Vercel production settings are staged; no deployment was started.")
	return nil
}

func verifyAdminRPC(ctx context.Context, conn *pgx.Conn) error {
	var adminID, sessionID string
	if err := conn.QueryRow(ctx, "select user_id::text from app.platform_admins where is_active").Scan(&adminID); err != nil {
		return errors.New("ERPmain does not have one active administrator")
	}
	if err := conn.QueryRow(ctx, "select id::text from auth.sessions where user_id=$1 order by created_at desc limit 1", adminID).Scan(&sessionID); err != nil {
		return errors.New("ERPmain administrator has no existing Auth session to verify")
	}
	claims := func(level string) string {
		value, _ := json.Marshal(map[string]string{"sub": adminID, "role": "authenticated", "aal": level, "session_id": sessionID})
		return string(value)
	}
	assumeRole := func(tx pgx.Tx, level string) error {
		if _, err := tx.Exec(ctx, "select set_config('request.jwt.claims',$1,true)", claims(level)); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, "set local role authenticated")
		return err
	}
	lowTx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	if err := assumeRole(lowTx, "aal1"); err != nil {
		lowTx.Rollback(context.Background())
		return err
	}
	var deniedPayload []byte
	deniedErr := lowTx.QueryRow(ctx, "select public.platform_admin_console()").Scan(&deniedPayload)
	lowTx.Rollback(context.Background())
	var pgErr *pgconn.PgError
	if !errors.As(deniedErr, &pgErr) || pgErr.Code != "42501" {
		return errors.New("ERPmain administrator console did not reject AAL1")
	}
	highTx, err := conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer highTx.Rollback(context.Background())
	if err := assumeRole(highTx, "aal2"); err != nil {
		return err
	}
	var sessionPayload, consolePayload, incidentsPayload []byte
	if err := highTx.QueryRow(ctx, "select public.platform_admin_session()").Scan(&sessionPayload); err != nil {
		return fmt.Errorf("ERPmain administrator session RPC: %w", err)
	}
	if err := highTx.QueryRow(ctx, "select public.platform_admin_console()").Scan(&consolePayload); err != nil {
		return fmt.Errorf("ERPmain administrator console RPC: %w", err)
	}
	if err := highTx.QueryRow(ctx, "select public.platform_admin_active_incidents()").Scan(&incidentsPayload); err != nil {
		return fmt.Errorf("ERPmain active incident queue RPC: %w", err)
	}
	var session, console, incidents map[string]any
	if json.Unmarshal(sessionPayload, &session) != nil || json.Unmarshal(consolePayload, &console) != nil || json.Unmarshal(incidentsPayload, &incidents) != nil {
		return errors.New("ERPmain administrator RPC returned malformed JSON")
	}
	admins, adminsOK := console["administrators"].([]any)
	queue, queueOK := incidents["incidents"].([]any)
	if session["userId"] != adminID || console["hardeningVersion"] != float64(60) || !adminsOK || len(admins) != 1 || !queueOK || len(queue) != 0 {
		return errors.New("ERPmain administrator RPC results failed the expected baseline")
	}
	if err := highTx.Rollback(ctx); err != nil {
		return err
	}
	fmt.Println("ERPmain AAL1 denied; AAL2 administrator session, incident console, and active queue returned expected results. Test audit writes were rolled back.")
	return nil
}

func inspectProduction(ctx context.Context, conn *pgx.Conn) error {
	var authUsers, identities, admins, tenantUsers, companies, factors, verifiedAdminFactors, adminSessions, storageObjects, storageBuckets int
	var consoleReads, incidentQueueReads int
	var schemaReady bool
	if err := conn.QueryRow(ctx, "select count(*) from auth.users").Scan(&authUsers); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from storage.objects").Scan(&storageObjects); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from storage.buckets").Scan(&storageBuckets); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from auth.identities").Scan(&identities); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from auth.mfa_factors").Scan(&factors); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from auth.mfa_factors f join app.platform_admins a on a.user_id=f.user_id where f.status='verified' and f.factor_type='totp'").Scan(&verifiedAdminFactors); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from auth.sessions s join app.platform_admins a on a.user_id=s.user_id").Scan(&adminSessions); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from app.platform_admins where is_active").Scan(&admins); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from public.users").Scan(&tenantUsers); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from public.companies").Scan(&companies); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, `select
		count(*) filter(where action='platform.security_console_read'),
		count(*) filter(where action='platform.active_incidents_read')
		from app.security_events`).Scan(&consoleReads, &incidentQueueReads); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select to_regclass('app.platform_admins') is not null").Scan(&schemaReady); err != nil {
		return err
	}
	fmt.Printf("ERPmain: %d Auth users, %d email identities, %d active platform admins, %d MFA factors (%d verified admin TOTP), %d admin sessions; %d tenant users, %d companies, %d Storage objects, %d buckets; application schema ready: %t.\n", authUsers, identities, admins, factors, verifiedAdminFactors, adminSessions, tenantUsers, companies, storageObjects, storageBuckets, schemaReady)
	fmt.Printf("ERPmain persisted administrator console reads: %d; active incident queue reads: %d.\n", consoleReads, incidentQueueReads)
	return inspectGatewayRole(ctx, conn, "ERPmain")
}

func schemaPush(ctx context.Context, conn *pgx.Conn, databaseURL, configuredValue, configDir string, apply bool) error {
	var users, buckets int
	var schemaReady bool
	if err := conn.QueryRow(ctx, "select count(*) from auth.users").Scan(&users); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select count(*) from storage.buckets").Scan(&buckets); err != nil {
		return err
	}
	if err := conn.QueryRow(ctx, "select to_regclass('app.platform_admins') is not null").Scan(&schemaReady); err != nil {
		return err
	}
	if users != 0 || buckets != 0 || schemaReady {
		return errors.New("ERPmain is not an empty migration target")
	}
	projectRoot, err := filepath.Abs(configDir)
	if err != nil {
		return errors.New("cannot locate project root")
	}
	args := []string{"--yes", "supabase@2.117.0", "db", "push", "--db-url", databaseURL, "--skip-vault", "--yes"}
	if !apply {
		args = append(args, "--dry-run")
	}
	command := exec.CommandContext(ctx, "npx", args...)
	command.Dir = projectRoot
	var output bytes.Buffer
	command.Stdout = &output
	command.Stderr = &output
	err = command.Run()
	u, _ := url.Parse(databaseURL)
	password, _ := u.User.Password()
	safeOutput := strings.ReplaceAll(output.String(), databaseURL, "[DB_URL_REDACTED]")
	safeOutput = strings.ReplaceAll(safeOutput, configuredValue, "[CREDENTIAL_REDACTED]")
	safeOutput = strings.ReplaceAll(safeOutput, password, "[PASSWORD_REDACTED]")
	if err != nil {
		if len(safeOutput) > 2400 {
			safeOutput = safeOutput[:2400]
		}
		return fmt.Errorf("schema push failed: %s", safeOutput)
	}
	fmt.Print(safeOutput)
	if apply {
		var migrated, users, buckets int
		var ready bool
		if err := conn.QueryRow(ctx, "select count(*) from supabase_migrations.schema_migrations").Scan(&migrated); err != nil {
			return err
		}
		if err := conn.QueryRow(ctx, "select count(*) from auth.users").Scan(&users); err != nil {
			return err
		}
		if err := conn.QueryRow(ctx, "select count(*) from storage.buckets").Scan(&buckets); err != nil {
			return err
		}
		if err := conn.QueryRow(ctx, "select to_regclass('app.platform_admins') is not null").Scan(&ready); err != nil {
			return err
		}
		if migrated != 58 || users != 0 || buckets != 2 || !ready {
			return fmt.Errorf("schema postcheck failed: %d migrations, %d users, %d buckets, schema ready %t", migrated, users, buckets, ready)
		}
		fmt.Println("ERPmain schema verified: 58 migrations, no users, two empty Storage buckets.")
	}
	return nil
}

func copyAdmin(ctx context.Context, source, target database) error {
	var schemaReady bool
	if err := target.conn.QueryRow(ctx, "select to_regclass('app.platform_admins') is not null").Scan(&schemaReady); err != nil || !schemaReady {
		return errors.New("ERPmain application migrations are not fully applied")
	}
	for _, table := range []string{"auth.users", "auth.identities", "app.platform_admins"} {
		oldColumns, err := columns(ctx, source.conn, table)
		if err != nil {
			return err
		}
		newColumns, err := columns(ctx, target.conn, table)
		if err != nil {
			return err
		}
		if !reflect.DeepEqual(oldColumns, newColumns) || len(oldColumns) == 0 {
			return fmt.Errorf("%s schema differs between projects; selective copy is unsafe", table)
		}
	}
	sourceTx, err := source.conn.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return err
	}
	defer sourceTx.Rollback(context.Background())
	var id, name string
	var active, confirmed, hasPassword, anonymous, tenantMember bool
	var identityCount, verifiedFactorCount int
	err = sourceTx.QueryRow(ctx, `
		select a.user_id::text, a.display_name, a.is_active,
		       u.email_confirmed_at is not null,
		       coalesce(u.encrypted_password,'') <> '',
		       coalesce(u.is_anonymous,false),
		       exists(select 1 from public.users p where p.id=a.user_id),
		       (select count(*) from auth.identities i where i.user_id=a.user_id and i.provider='email'),
		       (select count(*) from auth.mfa_factors f where f.user_id=a.user_id and f.status='verified')
		from app.platform_admins a join auth.users u on u.id=a.user_id
		where (select count(*) from app.platform_admins)=1`).Scan(
		&id, &name, &active, &confirmed, &hasPassword, &anonymous, &tenantMember, &identityCount, &verifiedFactorCount)
	if err != nil || !active || !confirmed || !hasPassword || anonymous || tenantMember || identityCount != 1 || verifiedFactorCount < 1 {
		return errors.New("source platform admin does not meet selective-migration preconditions")
	}
	targetTx, err := target.conn.Begin(ctx)
	if err != nil {
		return err
	}
	defer targetTx.Rollback(context.Background())
	for _, table := range []string{"auth.users", "auth.identities", "app.platform_admins", "public.users", "public.companies"} {
		var count int
		if err := targetTx.QueryRow(ctx, "select count(*) from "+table).Scan(&count); err != nil || count != 0 {
			return fmt.Errorf("ERPmain %s is not empty; no rows were copied", table)
		}
	}
	if err := copyRows(ctx, sourceTx, targetTx, "auth.users", "id", id); err != nil {
		return err
	}
	if err := copyRows(ctx, sourceTx, targetTx, "auth.identities", "user_id", id); err != nil {
		return err
	}
	if err := copyRows(ctx, sourceTx, targetTx, "app.platform_admins", "user_id", id); err != nil {
		return err
	}
	var copiedUsers, copiedIdentities, copiedAdmins int
	if err := targetTx.QueryRow(ctx, "select count(*) from auth.users").Scan(&copiedUsers); err != nil {
		return err
	}
	if err := targetTx.QueryRow(ctx, "select count(*) from auth.identities").Scan(&copiedIdentities); err != nil {
		return err
	}
	if err := targetTx.QueryRow(ctx, "select count(*) from app.platform_admins where is_active").Scan(&copiedAdmins); err != nil {
		return err
	}
	if copiedUsers != 1 || copiedIdentities != 1 || copiedAdmins != 1 {
		return errors.New("post-copy invariant failed; transaction was rolled back")
	}
	if err := targetTx.Commit(ctx); err != nil {
		return err
	}
	fmt.Println("Copied exactly one confirmed platform admin and email identity. Tenant users/data and MFA factors were not copied.")
	fmt.Println("The admin must sign in with the existing password, enroll new TOTP, and prove AAL2 before production cutover.")
	return nil
}

func columns(ctx context.Context, conn *pgx.Conn, table string) ([]column, error) {
	schema, name, ok := strings.Cut(table, ".")
	if !ok {
		return nil, errors.New("invalid table name")
	}
	rows, err := conn.Query(ctx, `select column_name, data_type, is_generated, is_identity, coalesce(identity_generation,'')
		from information_schema.columns where table_schema=$1 and table_name=$2 order by ordinal_position`, schema, name)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var result []column
	for rows.Next() {
		var c column
		if err := rows.Scan(&c.name, &c.dataType, &c.generated, &c.identity, &c.identityBy); err != nil {
			return nil, err
		}
		result = append(result, c)
	}
	return result, rows.Err()
}

func copyRows(ctx context.Context, source pgx.Tx, target pgx.Tx, table, key, userID string) error {
	query := fmt.Sprintf("select to_jsonb(t) from %s t where %s=$1 order by %s", table, key, key)
	rows, err := source.Query(ctx, query, userID)
	if err != nil {
		return err
	}
	var documents [][]byte
	for rows.Next() {
		var doc []byte
		if err := rows.Scan(&doc); err != nil {
			rows.Close()
			return err
		}
		documents = append(documents, doc)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	if len(documents) != 1 {
		return fmt.Errorf("%s must contain exactly one selected row", table)
	}
	schema, name, _ := strings.Cut(table, ".")
	columnRows, err := target.Query(ctx, `select column_name from information_schema.columns
		where table_schema=$1 and table_name=$2 and is_generated='NEVER' and is_identity='NO'
		order by ordinal_position`, schema, name)
	if err != nil {
		return err
	}
	var names []string
	for columnRows.Next() {
		var name string
		if err := columnRows.Scan(&name); err != nil {
			columnRows.Close()
			return err
		}
		names = append(names, pgx.Identifier{name}.Sanitize())
	}
	if err := columnRows.Err(); err != nil {
		columnRows.Close()
		return err
	}
	columnRows.Close()
	if len(names) == 0 {
		return fmt.Errorf("%s has no copyable columns", table)
	}
	columns := strings.Join(names, ",")
	insert := fmt.Sprintf("insert into %s (%s) select %s from jsonb_populate_record(null::%s,$1::jsonb)", table, columns, columns, table)
	if _, err := target.Exec(ctx, insert, documents[0]); err != nil {
		return fmt.Errorf("%s insert failed: %w", table, err)
	}
	return nil
}

func safeError(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return fmt.Sprintf("database error SQLSTATE %s at %s", pgErr.Code, pgErr.ConstraintName)
	}
	return err.Error()
}

func connectCause(err error) string {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return "SQLSTATE " + pgErr.Code
	}
	message := strings.ToLower(err.Error())
	if strings.Contains(message, "certificate") || strings.Contains(message, "x509") {
		return "TLS certificate verification failed"
	}
	if strings.Contains(message, "no such host") {
		return "DNS lookup failed"
	}
	if strings.Contains(message, "timeout") || strings.Contains(message, "deadline") {
		return "connection timed out"
	}
	return "network or authentication failure (details redacted)"
}
