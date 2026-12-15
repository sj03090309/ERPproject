// The gateway accepts only minimum metadata; document parsing stays on device.
package main

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const bodyLimit = 16384

type request struct {
	Operation string          `json:"operation"`
	Payload   json.RawMessage `json:"payload"`
}
type identity struct{ Sub, AAL, SessionID, Iss string }
type gateway struct {
	secret        string
	allowTestAAL1 bool
	auth          func(context.Context, string) (identity, error)
	execute       func(context.Context, identity, request) (json.RawMessage, error)
	ready         func(context.Context) error
	// slots 는 동시에 처리하는 업무 요청 수를 제한한다(nil 이면 제한 없음). DB 연결 풀(기본 4개)을
	// 한 사용자의 연속 요청이 독점해 다른 회사 사용자가 막히는 것을 막는다.
	slots  chan struct{}
	health *healthCache
}

// healthCache 는 인증 없이 부를 수 있는 /healthz 가 호출마다 DB 연결을 잡지 않도록 결과를 잠시 재사용한다.
type healthCache struct {
	mu  sync.Mutex
	at  time.Time
	err error
}

const healthTTL = 3 * time.Second

func (c *healthCache) check(ctx context.Context, ready func(context.Context) error) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if !c.at.IsZero() && time.Since(c.at) < healthTTL {
		return c.err
	}
	c.err = ready(ctx)
	c.at = time.Now()
	return c.err
}

func strictJSON(raw []byte, target any) error {
	d := json.NewDecoder(strings.NewReader(string(raw)))
	d.DisallowUnknownFields()
	if err := d.Decode(target); err != nil {
		return err
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("trailing JSON")
	}
	return nil
}

// Reject duplicate keys as well: different decoders must never choose different
// operations, identities or field values from the same JSON bytes.
func uniqueJSON(raw []byte) bool {
	d := json.NewDecoder(strings.NewReader(string(raw)))
	var walk func() bool
	walk = func() bool {
		t, err := d.Token()
		if err != nil {
			return false
		}
		if delim, ok := t.(json.Delim); ok {
			if delim == '{' {
				seen := map[string]bool{}
				for d.More() {
					key, e := d.Token()
					k, ok := key.(string)
					if e != nil || !ok || seen[k] {
						return false
					}
					seen[k] = true
					if !walk() {
						return false
					}
				}
			} else if delim == '[' {
				for d.More() {
					if !walk() {
						return false
					}
				}
			} else {
				return false
			}
			_, err = d.Token()
			return err == nil
		}
		return true
	}
	return walk() && func() bool { _, err := d.Token(); return err == io.EOF }()
}

var uuid = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$`)
var hash = regexp.MustCompile(`^[0-9a-f]{64}$`)
var number = regexp.MustCompile(`^[0-9]{10}$`)
var money = regexp.MustCompile(`^(0|[1-9][0-9]{0,19})(\.[0-9]{1,4})?$`)
var digits = regexp.MustCompile(`^[0-9]{1,19}$`)

func one(s string, values ...string) bool {
	for _, v := range values {
		if s == v {
			return true
		}
	}
	return false
}

// Exactly matches the public contract. DB remains the final authority for
// tenant, current membership, consent, immutable lineage and idempotency.
func validate(r request) bool {
	var p map[string]json.RawMessage
	if json.Unmarshal(r.Payload, &p) != nil || p == nil {
		return false
	}
	fields := map[string]string{
		"state": "", "members": "", "legacy_export": "", "audit": "beforeId",
		"record":        "id buyerNumber amount deliveredOn dueOn previousId reasonCode documentHash evidenceHashes",
		"decide":        "eventId decision reasonCode",
		"member_access": "userId role active", "client_event": "action", "legacy_receipt": "exportId payloadHash backupHash",
		"history": "beforeAt beforeId",
	}
	allowed, ok := fields[r.Operation]
	if !ok {
		return false
	}
	keys := strings.Fields(allowed)
	for k := range p {
		if !one(k, keys...) {
			return false
		}
	}
	for _, k := range keys {
		if _, ok := p[k]; !ok && r.Operation != "audit" {
			return false
		}
	}
	str := func(k string) string { var s string; _ = json.Unmarshal(p[k], &s); return s }
	// beforeId 는 operation 마다 형식이 다르다(history 는 UUID, audit 은 숫자). 아래 switch 에서 검사한다.
	for _, k := range []string{"id", "eventId", "grantId", "userId", "exportId"} {
		if _, ok := p[k]; ok && !uuid.MatchString(str(k)) {
			return false
		}
	}
	for _, k := range []string{"documentHash", "payloadHash", "backupHash"} {
		if _, ok := p[k]; ok && !hash.MatchString(str(k)) {
			return false
		}
	}
	switch r.Operation {
	case "record":
		var hashes []string
		if string(p["evidenceHashes"]) == "null" || json.Unmarshal(p["evidenceHashes"], &hashes) != nil || len(hashes) > 20 {
			return false
		}
		for _, h := range hashes {
			if !hash.MatchString(h) {
				return false
			}
		}
		for _, k := range []string{"deliveredOn", "dueOn"} {
			if len(str(k)) != 10 {
				return false
			}
			if _, e := time.Parse("2006-01-02", str(k)); e != nil {
				return false
			}
		}
		return number.MatchString(str("buyerNumber")) && money.MatchString(str("amount")) && str("dueOn") >= str("deliveredOn") && one(str("reasonCode"), "initial", "correction", "cancellation") && (string(p["previousId"]) == "null" || uuid.MatchString(str("previousId")))
	case "decide":
		return one(str("decision"), "confirmed", "disputed") && one(str("reasonCode"), "accepted", "amount", "date", "not_received", "other")
	case "member_access":
		return one(str("role"), "admin", "staff") && one(string(p["active"]), "true", "false")
	case "client_event":
		return one(str("action"), "vault.unlocked", "vault.backup", "vault.restored", "vault.download", "session.started", "session.ended", "deliveries.exported")
	case "history":
		// 화면이 가진 가장 오래된 거래의 created_at(PostgreSQL JSON 시각)과 id. DB 가 다시 검사한다.
		at := str("beforeAt")
		if len(at) < 20 || len(at) > 40 {
			return false
		}
		_, e := time.Parse(time.RFC3339Nano, at)
		return e == nil && uuid.MatchString(str("beforeId"))
	case "audit":
		return len(p) == 0 || digits.MatchString(str("beforeId"))
	}
	return true
}

func failure(w http.ResponseWriter, status int, code string) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": code})
}
func (g gateway) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.Path == "/healthz" && r.Method == http.MethodGet {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if g.ready != nil {
			var err error
			if g.health != nil {
				err = g.health.check(ctx, g.ready)
			} else {
				err = g.ready(ctx)
			}
			if err != nil {
				failure(w, http.StatusServiceUnavailable, "NOT_READY")
				return
			}
		}
		_, _ = w.Write([]byte(`{"status":"ok"}`))
		return
	}
	if r.URL.Path != "/v1/workspace" || r.Method != http.MethodPost {
		failure(w, 404, "NOT_FOUND")
		return
	}
	if len(g.secret) < 32 || subtle.ConstantTimeCompare([]byte(r.Header.Get("X-Gateway-Key")), []byte(g.secret)) != 1 {
		failure(w, 403, "FORBIDDEN")
		return
	}
	if r.Header.Get("Content-Type") != "application/json" || r.Header.Get("Content-Encoding") != "" {
		failure(w, 415, "INVALID_REQUEST")
		return
	}
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, bodyLimit))
	var req request
	if err != nil || !uniqueJSON(raw) || strictJSON(raw, &req) != nil || !validate(req) {
		failure(w, 400, "INVALID_REQUEST")
		return
	}
	if g.slots != nil {
		select {
		case g.slots <- struct{}{}:
			defer func() { <-g.slots }()
		default:
			failure(w, http.StatusTooManyRequests, "BUSY")
			return
		}
	}
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" || token == r.Header.Get("Authorization") || len(token) > 8192 {
		failure(w, 401, "UNAUTHENTICATED")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Second)
	defer cancel()
	id, err := g.auth(ctx, token)
	if err != nil {
		failure(w, 401, "UNAUTHENTICATED")
		return
	}
	if id.AAL != "aal2" && !(g.allowTestAAL1 && id.AAL == "aal1") {
		failure(w, 403, "mfa_required")
		return
	}
	result, err := g.execute(ctx, id, req)
	if err != nil {
		failure(w, 503, "GATEWAY_UNAVAILABLE")
		return
	}
	_, _ = w.Write(result)
}

// Supabase Auth validates the *same* token before any claim is trusted. This
// supports asymmetric and legacy HS256 projects without storing a signing key.
func authVerifier(base, key string) func(context.Context, string) (identity, error) {
	client := &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return func(ctx context.Context, token string) (identity, error) {
		deny := errors.New("invalid session")
		req, err := http.NewRequestWithContext(ctx, "GET", base+"/auth/v1/user", nil)
		if err != nil {
			return identity{}, deny
		}
		req.Header.Set("Authorization", "Bearer "+token)
		req.Header.Set("apikey", key)
		res, err := client.Do(req)
		if err != nil {
			return identity{}, deny
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			return identity{}, deny
		}
		var user struct {
			ID string `json:"id"`
		}
		if json.NewDecoder(io.LimitReader(res.Body, 256*1024)).Decode(&user) != nil || !uuid.MatchString(user.ID) {
			return identity{}, deny
		}
		parts := strings.Split(token, ".")
		if len(parts) != 3 {
			return identity{}, deny
		}
		body, err := base64.RawURLEncoding.DecodeString(parts[1])
		if err != nil || !uniqueJSON(body) {
			return identity{}, deny
		}
		var c struct {
			Sub       string `json:"sub"`
			AAL       string `json:"aal"`
			Aud       string `json:"aud"`
			Iss       string `json:"iss"`
			Role      string `json:"role"`
			Exp       int64  `json:"exp"`
			Nbf       int64  `json:"nbf"`
			SessionID string `json:"session_id"`
		}
		if json.Unmarshal(body, &c) != nil || c.Sub != user.ID || !uuid.MatchString(c.SessionID) || c.Aud != "authenticated" || c.Role != "authenticated" || c.Iss != base+"/auth/v1" || c.Exp <= time.Now().Unix() || c.Nbf > time.Now().Unix() {
			return identity{}, deny
		}
		return identity{c.Sub, c.AAL, c.SessionID, c.Iss}, nil
	}
}

func dbExecutor(pool *pgxpool.Pool) func(context.Context, identity, request) (json.RawMessage, error) {
	return func(ctx context.Context, id identity, r request) (json.RawMessage, error) {
		tx, err := pool.Begin(ctx)
		if err != nil {
			return nil, err
		}
		defer tx.Rollback(context.Background())
		if _, err = tx.Exec(ctx, "set local role napum_gateway"); err != nil {
			return nil, err
		}
		claims, _ := json.Marshal(map[string]string{"sub": id.Sub, "aal": id.AAL, "session_id": id.SessionID, "role": "authenticated", "iss": id.Iss})
		if _, err = tx.Exec(ctx, "select set_config('request.jwt.claims',$1,true), set_config('statement_timeout','8000',true), set_config('lock_timeout','3000',true)", string(claims)); err != nil {
			return nil, err
		}
		var out json.RawMessage
		err = tx.QueryRow(ctx, "select public.secure_workspace($1,$2::jsonb)", r.Operation, string(r.Payload)).Scan(&out)
		if err != nil {
			// SQL exceptions are never reflected with query details or identifiers.
			var denied *pgconn.PgError
			if errors.As(err, &denied) && denied.Code == "42501" {
				return json.RawMessage(`{"error":"FORBIDDEN"}`), nil
			}
			return nil, err
		}
		if err = tx.Commit(ctx); err != nil {
			return nil, err
		}
		return out, nil
	}
}

// Health must exercise the same role switch as a business request. A TCP ping
// can succeed while every request fails because SET membership was revoked.
func databaseReady(pool *pgxpool.Pool) func(context.Context) error {
	return func(ctx context.Context) error {
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		defer tx.Rollback(context.Background())
		if _, err = tx.Exec(ctx, "set local role napum_gateway"); err != nil {
			return err
		}
		var allowed bool
		if err = tx.QueryRow(ctx, "select has_function_privilege(current_user,'public.secure_workspace(text,jsonb)','EXECUTE')").Scan(&allowed); err != nil {
			return err
		}
		if !allowed {
			return errors.New("gateway permission unavailable")
		}
		return nil
	}
}

func trustedURL(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return false
	}
	return u.Scheme == "https" || (u.Scheme == "http" && net.ParseIP(u.Hostname()).IsLoopback())
}

func listenAddress(getenv func(string) string) (string, error) {
	if address := strings.TrimSpace(getenv("GATEWAY_LISTEN")); address != "" {
		return address, nil
	}
	if port := strings.TrimSpace(getenv("PORT")); port != "" {
		n, err := strconv.Atoi(port)
		if err != nil || n < 1 || n > 65535 {
			return "", errors.New("invalid PORT")
		}
		return "0.0.0.0:" + port, nil
	}
	return "127.0.0.1:8081", nil
}

func localTestAAL1Enabled(base, address, flag string) bool {
	if flag != "1" || base != "https://mjawogjncaxksgjrxput.supabase.co" {
		return false
	}
	host, _, err := net.SplitHostPort(address)
	return err == nil && net.ParseIP(host).IsLoopback()
}

func main() {
	if len(os.Args) == 2 && os.Args[1] == "healthcheck" {
		client := &http.Client{Timeout: 3 * time.Second}
		response, err := client.Get("http://127.0.0.1:8081/healthz")
		if err != nil || response.StatusCode != http.StatusOK {
			os.Exit(1)
		}
		_ = response.Body.Close()
		return
	}
	base := strings.TrimRight(os.Getenv("SUPABASE_URL"), "/")
	secret := os.Getenv("GATEWAY_SHARED_KEY")
	if !trustedURL(base) || len(secret) < 32 || os.Getenv("SUPABASE_PUBLISHABLE_KEY") == "" {
		log.Fatal("Missing secure gateway configuration")
	}
	config, err := pgxpool.ParseConfig(os.Getenv("GATEWAY_DATABASE_URL"))
	if err != nil {
		log.Fatal("Invalid gateway database configuration")
	}
	// TLS must verify the database identity, except for explicit loopback tests.
	if !net.ParseIP(config.ConnConfig.Host).IsLoopback() && (config.ConnConfig.TLSConfig == nil || config.ConnConfig.TLSConfig.InsecureSkipVerify || len(config.ConnConfig.Fallbacks) > 0) {
		log.Fatal("Database TLS verification is required")
	}
	config.MaxConns = 4
	if limit := os.Getenv("GATEWAY_DB_MAX_CONNS"); limit != "" {
		n, e := strconv.Atoi(limit)
		if e != nil || n < 1 || n > 16 {
			log.Fatal("Invalid DB connection limit")
		}
		config.MaxConns = int32(n)
	}
	config.MinConns = 0
	config.MaxConnLifetime = 30 * time.Minute
	config.ConnConfig.DefaultQueryExecMode = pgx.QueryExecModeExec
	pool, err := pgxpool.NewWithConfig(context.Background(), config)
	if err != nil {
		log.Fatal("Gateway database unavailable")
	}
	defer pool.Close()
	// A privileged URL must never silently turn the gateway into an owner client.
	var safe bool
	startup, finishStartup := context.WithTimeout(context.Background(), 10*time.Second)
	err = pool.QueryRow(startup, `select not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb) and pg_has_role(current_user,'napum_gateway','SET') from pg_roles where rolname=current_user`).Scan(&safe)
	finishStartup()
	if err != nil {
		var databaseError *pgconn.PgError
		if errors.As(err, &databaseError) {
			log.Fatalf("Gateway privilege verification query failed (SQLSTATE %s)", databaseError.Code)
		}
		// Connection errors contain the host and login name, but pgx never
		// includes the password. Keep this server-side so production failures
		// are diagnosable without weakening the public health response.
		log.Fatalf("Gateway privilege verification query failed (%T): %v", err, err)
	}
	if !safe {
		log.Fatal("A dedicated, unprivileged gateway login is required")
	}
	address, err := listenAddress(os.Getenv)
	if err != nil {
		log.Fatal("Invalid gateway listener configuration")
	}
	server := &http.Server{Addr: address, Handler: gateway{
		secret:        secret,
		allowTestAAL1: localTestAAL1Enabled(base, address, os.Getenv("NAPUM_LOCAL_TEST_MFA_BYPASS")),
		auth:          authVerifier(base, os.Getenv("SUPABASE_PUBLISHABLE_KEY")),
		execute:       dbExecutor(pool),
		ready:         databaseReady(pool),
		slots:         make(chan struct{}, 16),
		health:        &healthCache{},
	}, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16384}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()
	log.Print("Security gateway ready") // Never log tokens, payloads or connection strings.
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatal("Gateway listener failed")
	}
}
