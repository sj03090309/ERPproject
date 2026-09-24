package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"
)

func functionDefinition(ctx context.Context, conn *pgx.Conn, signature string) (string, error) {
	var definition string
	err := conn.QueryRow(ctx, "select pg_get_functiondef($1::regprocedure)", signature).Scan(&definition)
	return definition, err
}

func testMfaPhase(ctx context.Context, test, prod *pgx.Conn, configDir, phase string) error {
	const company = "app.current_company_id()"
	const active = "app.require_active_session()"
	const operator = "public.platform_admin_session()"
	const operatorGuard = "app.require_platform_admin()"
	var releaseCount int
	if err := test.QueryRow(ctx, "select count(*) from supabase_migrations.schema_migrations where version in ('0059','0060','0061','0062')").Scan(&releaseCount); err != nil || releaseCount != 4 {
		return errors.New("test DB is missing the expected security release")
	}
	productionCompany, err := functionDefinition(ctx, prod, company)
	if err != nil {
		return errors.New("production MFA boundary cannot be inspected")
	}
	productionActive, err := functionDefinition(ctx, prod, active)
	if err != nil {
		return errors.New("production MFA boundary cannot be inspected")
	}
	productionOperator, err := functionDefinition(ctx, prod, operator)
	if err != nil {
		return errors.New("production administrator boundary cannot be inspected")
	}
	productionGuard, err := functionDefinition(ctx, prod, operatorGuard)
	if err != nil {
		return errors.New("production administrator boundary cannot be inspected")
	}
	if strings.Contains(productionCompany, testRef) || strings.Contains(productionActive, testRef) ||
		!strings.Contains(productionCompany, "'aal2'") || !strings.Contains(productionActive, "'aal2'") ||
		!strings.Contains(productionOperator, "'aal2'") || !strings.Contains(productionGuard, "'aal2'") ||
		strings.Contains(productionCompany, "'aal1'") || strings.Contains(productionActive, "'aal1'") ||
		strings.Contains(productionOperator, "'aal1'") || strings.Contains(productionGuard, "'aal1'") ||
		strings.Contains(productionOperator, testRef) || strings.Contains(productionGuard, testRef) {
		return errors.New("production MFA boundary differs from the required AAL2-only state")
	}
	testCompany, err := functionDefinition(ctx, test, company)
	if err != nil {
		return errors.New("test company boundary cannot be inspected")
	}
	testActive, err := functionDefinition(ctx, test, active)
	if err != nil {
		return errors.New("test session boundary cannot be inspected")
	}
	testOperator, err := functionDefinition(ctx, test, operator)
	if err != nil {
		return errors.New("test administrator boundary cannot be inspected")
	}
	testGuard, err := functionDefinition(ctx, test, operatorGuard)
	if err != nil {
		return errors.New("test administrator boundary cannot be inspected")
	}
	if !strings.Contains(testCompany, "company_security_hold_active") || !strings.Contains(testCompany, "session_access_allowed") ||
		!strings.Contains(testActive, "app.current_company_id") ||
		!strings.Contains(testOperator, "session_access_allowed") || !strings.Contains(testGuard, "session_access_allowed") ||
		!strings.Contains(testOperator, "platform_admin_tenant_conflict") || !strings.Contains(testGuard, "platform_admin_tenant_conflict") ||
		!strings.Contains(testOperator, "'aal2'") || !strings.Contains(testGuard, "'aal2'") {
		return errors.New("test MFA boundary differs from the reviewed security release")
	}
	tenantEnabled := strings.Contains(testCompany, testRef) && strings.Contains(testActive, testRef)
	adminEnabled := strings.Contains(testOperator, testRef) && strings.Contains(testGuard, testRef) &&
		strings.Contains(testOperator, "'aal1'") && strings.Contains(testGuard, "'aal1'")
	if (strings.Contains(testCompany, testRef) != strings.Contains(testActive, testRef)) ||
		(strings.Contains(testOperator, testRef) != strings.Contains(testGuard, testRef)) ||
		(strings.Contains(testOperator, "'aal1'") != strings.Contains(testGuard, "'aal1'")) {
		return errors.New("test MFA overlay is partially applied")
	}
	if phase == "test-mfa-check" || (tenantEnabled && adminEnabled) {
		fmt.Printf("Test tenant MFA bypass enabled: %t; test administrator MFA bypass enabled: %t; production remains AAL2-only.\n", tenantEnabled, adminEnabled)
		return nil
	}
	root, err := filepath.Abs(configDir)
	if err != nil {
		return errors.New("test MFA overlay path cannot be resolved")
	}
	raw, err := os.ReadFile(filepath.Join(root, "supabase/test-only/enable_mfa_bypass.sql"))
	if err != nil {
		return errors.New("test MFA overlay file cannot be read")
	}
	parts := strings.Split(string(raw), "$$;")
	if len(parts) != 5 || strings.TrimSpace(parts[4]) != "" {
		return errors.New("test MFA overlay must contain exactly four functions")
	}
	tx, err := test.Begin(ctx)
	if err != nil {
		return errors.New("test MFA transaction could not start")
	}
	defer tx.Rollback(context.Background())
	for _, part := range parts[:4] {
		if _, err := tx.Exec(ctx, part+"$$;"); err != nil {
			return fmt.Errorf("test MFA overlay SQL failed: %w", err)
		}
	}
	var appliedCompany, appliedActive, appliedOperator, appliedGuard string
	if err := tx.QueryRow(ctx, "select pg_get_functiondef('app.current_company_id()'::regprocedure)").Scan(&appliedCompany); err != nil {
		return err
	}
	if err := tx.QueryRow(ctx, "select pg_get_functiondef('app.require_active_session()'::regprocedure)").Scan(&appliedActive); err != nil {
		return err
	}
	if err := tx.QueryRow(ctx, "select pg_get_functiondef('public.platform_admin_session()'::regprocedure)").Scan(&appliedOperator); err != nil {
		return err
	}
	if err := tx.QueryRow(ctx, "select pg_get_functiondef('app.require_platform_admin()'::regprocedure)").Scan(&appliedGuard); err != nil {
		return err
	}
	if !strings.Contains(appliedCompany, testRef) || !strings.Contains(appliedActive, testRef) ||
		!strings.Contains(appliedOperator, testRef) || !strings.Contains(appliedGuard, testRef) ||
		!strings.Contains(appliedCompany, "session_access_allowed") || !strings.Contains(appliedActive, "app.current_company_id") ||
		!strings.Contains(appliedOperator, "session_access_allowed") || !strings.Contains(appliedGuard, "session_access_allowed") ||
		!strings.Contains(appliedOperator, "'aal1'") || !strings.Contains(appliedGuard, "'aal1'") {
		return errors.New("test MFA overlay verification failed")
	}
	if err := tx.Commit(ctx); err != nil {
		return errors.New("test MFA overlay transaction could not commit")
	}
	fmt.Println("Test tenant and administrator MFA bypass applied; production remains AAL2-only.")
	return nil
}
