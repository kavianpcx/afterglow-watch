package main

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
)

const directCookie = "afterglow_direct"

func loopbackHostname(host string) bool {
	a, err := netip.ParseAddr(host)
	return strings.EqualFold(host, "localhost") || (err == nil && a.Unmap().IsLoopback())
}

// publicOrigin accepts the operator's canonical client address only. The app
// neither discovers an external IP nor establishes a tunnel automatically.
func publicOrigin(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.User != nil || u.Opaque != "" ||
		(u.Path != "" && u.Path != "/") || u.RawPath != "" || strings.ContainsAny(raw, "?#") ||
		u.Hostname() == "" || strings.HasSuffix(u.Host, ":") ||
		(u.Scheme != "http" && u.Scheme != "https") {
		return nil, fmt.Errorf("--public-url must be an HTTP(S) origin without a path, query, credentials, or fragment")
	}
	host := u.Hostname()
	a, ipErr := netip.ParseAddr(host)
	if ipErr == nil && a.Zone() != "" {
		return nil, fmt.Errorf("--public-url does not accept scoped IP addresses")
	}
	if ipErr != nil && (strings.Contains(host, ":") || strings.HasPrefix(u.Host, "[")) {
		return nil, fmt.Errorf("--public-url contains an invalid IP address")
	}
	if u.Port() != "" {
		p, err := strconv.Atoi(u.Port())
		if err != nil || p < 1 || p > 65535 {
			return nil, fmt.Errorf("--public-url contains an invalid port")
		}
	}
	if u.Scheme == "http" && !loopbackHostname(host) && (ipErr != nil || !a.Unmap().IsPrivate()) {
		return nil, fmt.Errorf("--public-url requires HTTPS outside loopback and private LAN IPs")
	}
	if (u.Scheme == "http" && u.Port() == "80") || (u.Scheme == "https" && u.Port() == "443") {
		u.Host = host
		if strings.Contains(host, ":") {
			u.Host = "[" + host + "]"
		}
	}
	if ipErr == nil && (a.IsUnspecified() || a.IsMulticast()) {
		return nil, fmt.Errorf("--public-url cannot use an unspecified or multicast IP address")
	}
	u.Path = "/"
	return u, nil
}

func localAddress(listener net.Addr) string {
	actual := listener.(*net.TCPAddr)
	host := "127.0.0.1"
	if actual.IP.IsLoopback() {
		host = actual.IP.String()
	} else if !actual.IP.IsUnspecified() {
		return "" // Explicitly bound to a non-loopback IP; require --public-url.
	}
	return "http://" + net.JoinHostPort(host, strconv.Itoa(actual.Port)) + "/"
}

func (s *watchServer) advertisedURL(r *http.Request) string {
	if s.public != nil && strings.EqualFold(r.Host, s.public.Host) {
		return s.public.String()
	}
	return ""
}

func (s *watchServer) directAllowed(r *http.Request) bool {
	if s.public != nil {
		return s.advertisedURL(r) != ""
	}
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	from, _, err := net.SplitHostPort(r.RemoteAddr)
	ip, ipErr := netip.ParseAddr(from)
	return err == nil && ipErr == nil && ip.Unmap().IsLoopback() && loopbackHostname(host)
}

func (s *watchServer) directSessionCookie(w http.ResponseWriter, r *http.Request, token string, age int) {
	http.SetCookie(w, &http.Cookie{
		Name: directCookie, Value: token, Path: "/api/connect", Secure: s.secure || r.TLS != nil,
		HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: age,
	})
}

func (s *watchServer) config(w http.ResponseWriter, r *http.Request) {
	on := s.ffmpeg != ""
	mode := s.activeMode()
	apiJSON(w, http.StatusOK, map[string]any{
		"version": version, "roomMode": mode, "directRoom": mode == modeDirect && s.directAllowed(r), "serverURL": s.advertisedURL(r), "maxUploadBytes": s.limit,
		"conversion": on, "transcoding": on, "extensions": acceptedExtensions(on),
	})
}
