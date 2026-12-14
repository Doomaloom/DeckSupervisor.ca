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

func TestNewModeSwitch(t *testing.T) {
	key := base64.StdEncoding.EncodeToString([]byte(strings.Repeat("k", 32)))
	good := map[string]string{"DATA_VERSION": "2", "ALLOWED_ORIGINS": "https://App.example.test, http://localhost:3000", "SESSION_ENVELOPE_KEY": key}
	for _, v := range []string{"", "1"} {
		if m, err := load(map[string]string{"DATA_VERSION": v}).NewMode(); err != nil || m.Enabled {
			t.Errorf("DATA_VERSION=%q: %+v %v", v, m, err)
		}
	}
	m, err := load(good).NewMode()
	if err != nil || !m.Enabled || m.Idle != 10*time.Minute || m.Absolute != 12*time.Hour || m.AllowedOrigins[0] != "https://app.example.test" {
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
	for name, c := range map[string]Config{
		"unknown version": with("DATA_VERSION", "3"), "version word": with("DATA_VERSION", "new"),
		"no origins": with("ALLOWED_ORIGINS", ""), "wildcard": with("ALLOWED_ORIGINS", "*"), "wildcard host": with("ALLOWED_ORIGINS", "https://*.example.test"),
		"path": with("ALLOWED_ORIGINS", "https://app.example.test/x"), "no scheme": with("ALLOWED_ORIGINS", "app.example.test"),
		"short key": with("SESSION_ENVELOPE_KEY", base64.StdEncoding.EncodeToString([]byte("short"))), "no key": with("SESSION_ENVELOPE_KEY", ""),
		"bad idle": with("SESSION_IDLE_TIMEOUT", "ten"), "zero idle": with("SESSION_IDLE_TIMEOUT", "0s"),
		"idle over absolute": with("SESSION_IDLE_TIMEOUT", "13h"), "absolute too long": with("SESSION_ABSOLUTE_TIMEOUT", "9000h"),
	} {
		if _, err := c.NewMode(); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	if m, err := with("SESSION_IDLE_TIMEOUT", "5m").NewMode(); err != nil || m.Idle != 5*time.Minute {
		t.Errorf("configurable idle: %+v %v", m, err)
	}
}
