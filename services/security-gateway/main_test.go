package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestListenAddress(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want string
		err  bool
	}{
		{name: "local default", env: map[string]string{}, want: "127.0.0.1:8081"},
		{name: "explicit listener", env: map[string]string{"GATEWAY_LISTEN": "0.0.0.0:8081", "PORT": "80"}, want: "0.0.0.0:8081"},
		{name: "managed container port", env: map[string]string{"PORT": "8080"}, want: "0.0.0.0:8080"},
		{name: "invalid managed port", env: map[string]string{"PORT": "70000"}, err: true},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := listenAddress(func(name string) string { return tc.env[name] })
			if (err != nil) != tc.err {
				t.Fatalf("listenAddress() error = %v, want error %v", err, tc.err)
			}
			if got != tc.want {
				t.Fatalf("listenAddress() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestGatewayBoundary(t *testing.T) {
	key := strings.Repeat("test-only-", 4)
	executed := 0
	g := gateway{secret: key, auth: func(_ context.Context, token string) (identity, error) {
		if token == "bad" {
			return identity{}, errors.New("bad")
		}
		if token == "aal1" {
			return identity{Sub: "user", AAL: "aal1"}, nil
		}
		return identity{Sub: "user", AAL: "aal2"}, nil
	}, execute: func(_ context.Context, _ identity, _ request) (json.RawMessage, error) {
		executed++
		return json.RawMessage(`{"ok":true}`), nil
	}}
	for _, tc := range []struct {
		name, body, token, key string
		status                 int
	}{
		{"valid", `{"operation":"state","payload":{}}`, "valid", key, 200},
		{"key", `{"operation":"state","payload":{}}`, "valid", "", 403},
		{"invalid token", `{"operation":"state","payload":{}}`, "bad", key, 401},
		{"mfa", `{"operation":"state","payload":{}}`, "aal1", key, 403},
		{"private field", `{"operation":"state","payload":{"unitPrice":"PRIVATE"}}`, "valid", key, 400},
		{"unknown operation", `{"operation":"sql","payload":{}}`, "valid", key, 400},
		{"duplicate", `{"operation":"state","operation":"state","payload":{}}`, "valid", key, 400},
		{"nested duplicate", `{"operation":"member_access","payload":{"userId":"fff0eb01-558b-4314-91d6-9f8b3012875a","role":"admin","active":true,"active":false}}`, "valid", key, 400},
		{"oversize", strings.Repeat("x", bodyLimit+1), "valid", key, 400},
		{"null", `{"operation":"state","payload":null}`, "valid", key, 400},
		{"trailing", `{"operation":"state","payload":{}} {}`, "valid", key, 400},
		{"history bad time", `{"operation":"history","payload":{"beforeAt":"yesterday","beforeId":"fff0eb01-558b-4314-91d6-9f8b3012875a"}}`, "valid", key, 400},
		{"history bad id", `{"operation":"history","payload":{"beforeAt":"2026-09-21T01:02:03.123456+00:00","beforeId":"x"}}`, "valid", key, 400},
		{"audit uuid cursor", `{"operation":"audit","payload":{"beforeId":"fff0eb01-558b-4314-91d6-9f8b3012875a"}}`, "valid", key, 400},
		{"audit text cursor", `{"operation":"audit","payload":{"beforeId":"x"}}`, "valid", key, 400},
		{"history missing id", `{"operation":"history","payload":{"beforeAt":"2026-09-21T01:02:03.123456+00:00"}}`, "valid", key, 400},
		{"history extra", `{"operation":"history","payload":{"beforeAt":"2026-09-21T01:02:03.123456+00:00","beforeId":"fff0eb01-558b-4314-91d6-9f8b3012875a","limit":5000}}`, "valid", key, 400},
		{"unknown client action", `{"operation":"client_event","payload":{"action":"deliveries.deleted"}}`, "valid", key, 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest("POST", "/v1/workspace", strings.NewReader(tc.body))
			r.Header.Set("Content-Type", "application/json")
			r.Header.Set("Authorization", "Bearer "+tc.token)
			r.Header.Set("X-Gateway-Key", tc.key)
			w := httptest.NewRecorder()
			g.ServeHTTP(w, r)
			if w.Code != tc.status {
				t.Fatalf("status %d, wanted %d", w.Code, tc.status)
			}
		})
	}
	if executed != 1 {
		t.Fatalf("unauthorized request reached DB: %d", executed)
	}
	// 이전 거래 보기·CSV 내려받기 기록은 정확한 형식이면 DB 로 간다.
	for _, body := range []string{
		`{"operation":"history","payload":{"beforeAt":"2026-09-21T01:02:03.123456+00:00","beforeId":"fff0eb01-558b-4314-91d6-9f8b3012875a"}}`,
		`{"operation":"history","payload":{"beforeAt":"2026-09-21T01:02:03Z","beforeId":"fff0eb01-558b-4314-91d6-9f8b3012875a"}}`,
		`{"operation":"client_event","payload":{"action":"deliveries.exported"}}`,
		`{"operation":"audit","payload":{}}`,
		`{"operation":"audit","payload":{"beforeId":"123"}}`,
	} {
		before := executed
		r := httptest.NewRequest("POST", "/v1/workspace", strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer valid")
		r.Header.Set("X-Gateway-Key", key)
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		if w.Code != 200 || executed != before+1 {
			t.Fatalf("valid request rejected: %s status=%d", body, w.Code)
		}
	}
	executed = 1
	g.allowTestAAL1 = true
	r := httptest.NewRequest("POST", "/v1/workspace", strings.NewReader(`{"operation":"state","payload":{}}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer aal1")
	r.Header.Set("X-Gateway-Key", key)
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != 200 || executed != 2 {
		t.Fatalf("test-only AAL1 request was not accepted: status=%d executed=%d", w.Code, executed)
	}
}

func TestLocalTestAAL1Scope(t *testing.T) {
	testURL := "https://mjawogjncaxksgjrxput.supabase.co"
	if !localTestAAL1Enabled(testURL, "127.0.0.1:8081", "1") {
		t.Fatal("isolated loopback test gateway should allow AAL1")
	}
	for _, tc := range []struct{ base, address, flag string }{
		{testURL, "0.0.0.0:8081", "1"},
		{testURL, "127.0.0.1:8081", "0"},
		{"https://aaaaaaaaaaaaaaaaaaaa.supabase.co", "127.0.0.1:8081", "1"},
	} {
		if localTestAAL1Enabled(tc.base, tc.address, tc.flag) {
			t.Fatalf("AAL1 enabled outside isolated test gateway: %+v", tc)
		}
	}
}

func TestHealthDoesNotExposeConfiguration(t *testing.T) {
	g := gateway{ready: func(context.Context) error { return nil }}
	r := httptest.NewRequest(http.MethodGet, "/healthz", nil)
	w := httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"status":"ok"}` {
		t.Fatalf("unexpected health response: %d %s", w.Code, w.Body.String())
	}

	g.ready = func(context.Context) error { return errors.New("database unavailable") }
	w = httptest.NewRecorder()
	g.ServeHTTP(w, r)
	if w.Code != http.StatusServiceUnavailable || strings.Contains(w.Body.String(), "database") {
		t.Fatalf("health failure leaked details: %d %s", w.Code, w.Body.String())
	}
}

func TestAuthClaimsOnlyAfterValidation(t *testing.T) {
	id := "fff0eb01-558b-4314-91d6-9f8b3012875a"
	accepted := ""
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+accepted || r.Header.Get("apikey") != "public-key" {
			w.WriteHeader(401)
			return
		}
		json.NewEncoder(w).Encode(map[string]string{"id": id})
	}))
	defer server.Close()
	claims := map[string]any{"sub": id, "aal": "aal2", "session_id": id, "aud": "authenticated", "role": "authenticated", "iss": server.URL + "/auth/v1", "exp": time.Now().Unix() + 60}
	token := func() string {
		raw, _ := json.Marshal(claims)
		return "header." + base64.RawURLEncoding.EncodeToString(raw) + ".signature"
	}
	verify := authVerifier(server.URL, "public-key")
	accepted = token()
	if result, err := verify(context.Background(), accepted); err != nil || result.Sub != id || result.Iss != server.URL+"/auth/v1" {
		t.Fatal("valid token rejected")
	}
	if _, err := verify(context.Background(), accepted+"tampered"); err == nil {
		t.Fatal("unverified token accepted")
	}
	for field, value := range map[string]any{"session_id": "", "iss": "https://other-project/auth/v1", "aud": "service_role", "role": "service_role", "sub": "aaa0eb01-558b-4314-91d6-9f8b3012875a", "exp": time.Now().Unix() - 1, "nbf": time.Now().Unix() + 60} {
		before, had := claims[field]
		claims[field] = value
		accepted = token()
		if _, err := verify(context.Background(), accepted); err == nil {
			t.Fatalf("bad %s accepted", field)
		}
		if had {
			claims[field] = before
		} else {
			delete(claims, field)
		}
	}
}

func FuzzJSONBoundary(f *testing.F) {
	f.Add([]byte(`{"operation":"state","payload":{}}`))
	f.Add([]byte(`{"operation":"state","payload":{"x":1,"x":2}}`))
	f.Fuzz(func(t *testing.T, raw []byte) {
		if len(raw) > bodyLimit {
			return
		}
		if uniqueJSON(raw) {
			var r request
			if strictJSON(raw, &r) == nil {
				validate(r)
			}
		}
	})
}

func TestGatewayConcurrencyLimit(t *testing.T) {
	key := strings.Repeat("test-only-", 4)
	release := make(chan struct{})
	started := make(chan struct{}, 2)
	g := gateway{secret: key, slots: make(chan struct{}, 1),
		auth: func(context.Context, string) (identity, error) { return identity{Sub: "user", AAL: "aal2"}, nil },
		execute: func(context.Context, identity, request) (json.RawMessage, error) {
			started <- struct{}{}
			<-release
			return json.RawMessage(`{"ok":true}`), nil
		}}
	send := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest("POST", "/v1/workspace", strings.NewReader(`{"operation":"state","payload":{}}`))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Authorization", "Bearer valid")
		r.Header.Set("X-Gateway-Key", key)
		w := httptest.NewRecorder()
		g.ServeHTTP(w, r)
		return w
	}
	done := make(chan int)
	go func() { done <- send().Code }()
	<-started
	if code := send().Code; code != http.StatusTooManyRequests {
		t.Fatalf("second concurrent request got %d, wanted 429", code)
	}
	close(release)
	if code := <-done; code != 200 {
		t.Fatalf("first request got %d", code)
	}
	if code := send().Code; code != 200 {
		t.Fatalf("slot was not released: %d", code)
	}
}

func TestHealthIsCached(t *testing.T) {
	calls := 0
	g := gateway{health: &healthCache{}, ready: func(context.Context) error { calls++; return nil }}
	for i := 0; i < 5; i++ {
		w := httptest.NewRecorder()
		g.ServeHTTP(w, httptest.NewRequest("GET", "/healthz", nil))
		if w.Code != 200 {
			t.Fatalf("health status %d", w.Code)
		}
	}
	if calls != 1 {
		t.Fatalf("health check hit the database %d times", calls)
	}
}
