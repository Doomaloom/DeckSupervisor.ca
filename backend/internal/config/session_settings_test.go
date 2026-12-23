package config

import (
	"encoding/base64"
	"strings"
	"testing"
	"time"
)

func load(env map[string]string) Config {
	return Load(func(k string) (string, bool) { v, ok := env[k]; return v, ok })
}

func TestServerSettings(t *testing.T) {
	key := base64.StdEncoding.EncodeToString([]byte("q7Zr1!mPx9Lw3#Tn5Vb8&Kc2Hd4Fg6Js"))
	good := map[string]string{"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://App.example.test, http://localhost:3000", "SESSION_ENVELOPE_KEY": key}
	for _, version := range []string{"", "2"} {
		good[EnvDataVersion] = version
		if _, err := load(good).SessionSettings(); err != nil {
			t.Fatalf("DATA_VERSION=%q: %v", version, err)
		}
		if _, err := load(map[string]string{EnvDataVersion: version}).SessionSettings(); err == nil {
			t.Fatalf("DATA_VERSION=%q allowed missing origins and session key", version)
		}
	}
	m, err := load(good).SessionSettings()
	if err != nil || m.Idle != 10*time.Minute || m.Absolute != 12*time.Hour || m.AllowedOrigins[0] != "https://app.example.test" {
		t.Fatalf("%+v %v", m, err)
	}
	with := func(k, v string) Config {
		e := map[string]string{}
		for a, b := range good {
			e[a] = b
		}
		e[k] = v
		return load(e)
	}
	for origin, reason := range map[string]string{
		"https://user:passwordMarker@hostMarker.test?token=queryMarker": "exact origin",
		"https://hostMarker.test:443":                                   "default port",
	} {
		_, err := with(EnvAllowedOrigins, "https://app.example.test,"+origin).SessionSettings()
		if err == nil || !strings.Contains(err.Error(), "ALLOWED_ORIGINS: entry 2") || !strings.Contains(err.Error(), reason) || strings.Contains(strings.ToLower(err.Error()), "marker") {
			t.Errorf("expected safe %s diagnostic for second entry, got %v", reason, err)
		}
	}
	for _, host := range []string{":8443", "app.example.test:65536", "app.example.test:0443", "app.example.test:08443", "app.example.test:"} {
		if _, err := with(EnvAllowedOrigins, "https://"+host).SessionSettings(); err == nil {
			t.Errorf("accepted invalid host or port %s", host)
		}
	}
	for name, c := range map[string]Config{
		"retired version": with("DATA_VERSION", "1"), "unknown version": with("DATA_VERSION", "3"), "version word": with("DATA_VERSION", "new"),
		"no origins": with("ALLOWED_ORIGINS", ""), "wildcard": with("ALLOWED_ORIGINS", "*"), "wildcard host": with("ALLOWED_ORIGINS", "https://*.example.test"),
		"path": with("ALLOWED_ORIGINS", "https://app.example.test/x"), "no scheme": with("ALLOWED_ORIGINS", "app.example.test"),
		"short key": with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString([]byte("short"))), "no key": with("SESSION_ENVELOPE_KEY", ""),
		"bad idle": with("SESSION_IDLE_TIMEOUT", "ten"), "zero idle": with("SESSION_IDLE_TIMEOUT", "0s"),
		"zero key":             with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32))),
		"one byte key":         with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString([]byte(strings.Repeat("k", 32)))),
		"repeated 8 byte key":  with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString([]byte(strings.Repeat("abcd1234", 4)))),
		"repeated 16 byte key": with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString([]byte(strings.Repeat("0123456789abcdef", 2)))),
		"https default port":   with("ALLOWED_ORIGINS", "https://app.example.test:443"), "http default port": with("ALLOWED_ORIGINS", "http://app.example.test:80"),
		"lookup rate zero": with("LOOKUP_RATE_PER_MINUTE", "0"), "lookup minute over hour": with("LOOKUP_RATE_PER_MINUTE", "100"),
		"idle over absolute": with("SESSION_IDLE_TIMEOUT", "13h"), "absolute too long": with("SESSION_ABSOLUTE_TIMEOUT", "9000h"),
	} {
		if _, err := c.SessionSettings(); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	if m, err := with("LOOKUP_RATE_PER_MINUTE", "3").SessionSettings(); err != nil || m.LookupPerMinute != 3 || m.LookupPerHour != 60 {
		t.Errorf("lookup rate: %+v %v", m, err)
	}
	const origins = "https://app.example.test:8443,http://localhost:3000,https://[::1]:8443,https://app.example.test:65535"
	if m, err := with(EnvAllowedOrigins, origins).SessionSettings(); err != nil || strings.Join(m.AllowedOrigins, ",") != origins {
		t.Errorf("non-default ports: %+v %v", m, err)
	}
	if m, err := with("SESSION_IDLE_TIMEOUT", "5m").SessionSettings(); err != nil || m.Idle != 5*time.Minute {
		t.Errorf("configurable idle: %+v %v", m, err)
	}
}
