package main

import (
	"errors"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCheckedURLFromPassword(t *testing.T) {
	password := "@punctuation!#?"
	actual, err := checkedURL(password, testRef, "ap-northeast-1", "/tmp/ca.crt")
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(actual)
	if err != nil {
		t.Fatal(err)
	}
	got, ok := u.User.Password()
	if !ok || got != password {
		t.Fatal("password was not URL-encoded safely")
	}
	if u.Query().Get("sslmode") != "verify-full" || u.Query().Get("sslrootcert") != "/tmp/ca.crt" {
		t.Fatal("TLS verification was not enforced")
	}
}

func TestCheckedURLRejectsWrongProject(t *testing.T) {
	wrong := "postgresql://postgres." + prodRef + ":some-password@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres"
	if _, err := checkedURL(wrong, testRef, "ap-northeast-1", "/tmp/ca.crt"); err == nil {
		t.Fatal("wrong project URL was accepted")
	}
}

func TestReadCredentialsRequiresPrivateFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".env.migration.local")
	if err := os.WriteFile(path, []byte("ERP_TEST_DATABASE_URL=placeholder\n"), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := readCredentials(path); err == nil {
		t.Fatal("world-readable credential file was accepted")
	}
	if err := os.Chmod(path, 0600); err != nil {
		t.Fatal(err)
	}
	values, err := readCredentials(path)
	if err != nil {
		t.Fatal(err)
	}
	if values["ERP_TEST_DATABASE_URL"] != "placeholder" {
		t.Fatal("credential was not parsed")
	}
}

func TestConnectCauseRedactsDetails(t *testing.T) {
	secret := "example-secret-value"
	result := connectCause(errors.New("connection failed for password " + secret))
	if strings.Contains(result, secret) || result == "" {
		t.Fatal("connection error was not safely classified")
	}
}
