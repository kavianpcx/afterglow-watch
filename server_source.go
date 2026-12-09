package main

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// No environment proxy, HTTP redirects, arbitrary ports, or non-DNS targets.
// Resolve once per import. Dial the checked numeric address, while HTTPS still
// verifies the certificate against the administrator-approved DNS hostname.
const maxSourceTime = 10 * time.Minute

func sourceHostname(s string) (string, bool) {
	s = strings.ToLower(s)
	if !strings.Contains(s, ".") || len(s) > 253 {
		return "", false
	}
	if _, err := netip.ParseAddr(s); err == nil {
		return "", false
	}
	for _, l := range strings.Split(s, ".") {
		if len(l) == 0 || len(l) > 63 || l[0] == '-' || l[len(l)-1] == '-' {
			return "", false
		}
		for _, c := range l {
			if !(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '-') {
				return "", false
			}
		}
	}
	if _, err := strconv.Atoi(s[strings.LastIndexByte(s, '.')+1:]); err == nil {
		return "", false
	}
	for _, suffix := range []string{".local", ".localhost", ".internal", ".home.arpa", ".onion", ".invalid"} {
		if strings.HasSuffix(s, suffix) {
			return "", false
		}
	}
	return s, true
}

func parseSourceHosts(raw string) (map[string]bool, error) {
	hosts := map[string]bool{}
	if strings.TrimSpace(raw) == "" {
		return hosts, nil
	}
	for _, entry := range strings.Split(raw, ",") {
		host, ok := sourceHostname(strings.TrimSpace(entry))
		if !ok {
			return nil, errors.New("--video-source-hosts requires comma-separated exact DNS hostnames without schemes, ports or wildcards")
		}
		hosts[host] = true
	}
	return hosts, nil
}

func (s *watchServer) sourceURL(raw string) (*url.URL, bool) {
	if len(raw) > 4096 || strings.ContainsAny(raw, "\\\r\n\t") {
		return nil, false
	}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" || u.Opaque != "" || u.User != nil || u.Fragment != "" || strings.Contains(u.Host, ":") {
		return nil, false
	}
	host, ok := sourceHostname(u.Host)
	if !ok || !s.sourceHosts[host] {
		return nil, false
	}
	u.Host = host
	return u, true
}

var deniedSourceNetworks = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("192.88.99.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"), netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001::/23"),
	netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"),
	netip.MustParsePrefix("3fff::/20"),
}
var publicSourceIPv6 = netip.MustParsePrefix("2000::/3")

func safeSourceIP(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || ip.Zone() != "" || (ip.Is6() && !publicSourceIPv6.Contains(ip)) {
		return false
	}
	for _, block := range deniedSourceNetworks {
		if block.Contains(ip) {
			return false
		}
	}
	return true
}

func fetchVideoSource(ctx context.Context, u *url.URL) (*http.Response, error) {
	return fetchTrustedSource(ctx, u, "video/*, application/octet-stream, application/ogg, application/x-matroska")
}

func fetchTrustedSource(ctx context.Context, u *url.URL, accept string) (*http.Response, error) {
	host := u.Hostname()
	resolver := net.Resolver{PreferGo: true}
	dnsContext, cancel := context.WithTimeout(ctx, 5*time.Second)
	addresses, err := resolver.LookupNetIP(dnsContext, "ip", host+".")
	cancel()
	if err != nil || len(addresses) == 0 {
		return nil, errors.New("source host is unavailable")
	}
	for _, ip := range addresses {
		if !safeSourceIP(ip) {
			return nil, errors.New("source address is not public")
		}
	}
	tr := &http.Transport{
		DisableCompression: true, DisableKeepAlives: true, MaxResponseHeaderBytes: 32 << 10,
		TLSHandshakeTimeout: 8 * time.Second, ResponseHeaderTimeout: 15 * time.Second,
		DialContext: func(ctx context.Context, network, endpoint string) (net.Conn, error) {
			if endpoint != net.JoinHostPort(host, "443") {
				return nil, errors.New("unexpected source endpoint")
			}
			d := net.Dialer{Timeout: 4 * time.Second}
			for _, ip := range addresses {
				conn, err := d.DialContext(ctx, network, net.JoinHostPort(ip.Unmap().String(), "443"))
				if err == nil {
					return conn, nil
				}
			}
			return nil, errors.New("source host did not connect")
		},
	}
	defer tr.CloseIdleConnections()
	c := &http.Client{Transport: tr, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", accept)
	req.Header.Set("User-Agent", "Afterglow-Watch")
	return c.Do(req)
}
