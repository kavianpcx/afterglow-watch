package org.afterglowwatch.client;

import java.net.URI;
import java.net.URISyntaxException;
import java.util.Locale;

final class ServerAddress {
    private static final String RELEASE_API =
        "https://api.github.com/repos/kavianpcx/afterglow-watch/releases/latest";
    private static final String LANOWATCH_RELEASE_API =
        "https://api.github.com/repos/kavianpcx/lanowatch/releases/latest";
    final URI origin;
    final boolean localHttp;

    private ServerAddress(URI origin) {
        this.origin = origin;
        this.localHttp = "http".equals(origin.getScheme());
    }

    static ServerAddress parse(String input) {
        String raw = input.trim();
        if (raw.isEmpty() || raw.length() > 350 || raw.indexOf('\\') >= 0) {
            throw new IllegalArgumentException("Enter the server address shown in your terminal.");
        }
        try {
            // Missing scheme is deliberately HTTPS. Explicit HTTP is required for LAN addresses.
            URI url = new URI(raw.contains("://") ? raw : "https://" + raw);
            String scheme = url.getScheme() == null ? "" : url.getScheme().toLowerCase(Locale.ROOT);
            String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.ROOT);
            int port = url.getPort();
            if ((!scheme.equals("http") && !scheme.equals("https")) || host.isEmpty()
                    || url.getRawUserInfo() != null || url.getRawQuery() != null
                    || url.getRawFragment() != null || port == 0 || port > 65535
                    || url.getRawAuthority().endsWith(":")
                    || (!url.getRawPath().isEmpty() && !url.getRawPath().equals("/"))) {
                throw new IllegalArgumentException("Use only a server address like https://watch.example.com, not a room link.");
            }
            if (scheme.equals("http") && !isLocalHost(host)) {
                throw new IllegalArgumentException("An Internet server must use HTTPS. HTTP is for a trusted private IPv4 address or localhost.");
            }
            if ((port == 80 && scheme.equals("http")) || (port == 443 && scheme.equals("https"))) port = -1;
            return new ServerAddress(new URI(scheme, null, host, port, null, null, null));
        } catch (URISyntaxException ex) {
            throw new IllegalArgumentException("That server address isn’t valid. Check the URL and port.");
        }
    }

    private static boolean isLocalHost(String host) {
        if (host.equals("localhost") || host.equals("[::1]")) return true;
        String[] parts = host.split("\\.", -1);
        if (parts.length != 4) return false;
        int[] ip = new int[4];
        for (int i=0; i<4; i++) {
            if (!parts[i].matches("0|[1-9][0-9]{0,2}")) return false;
            ip[i] = Integer.parseInt(parts[i]);
            if (ip[i] > 255) return false;
        }
        return ip[0] == 10 || ip[0] == 127
            || (ip[0] == 192 && ip[1] == 168)
            || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31);
    }

    String launchUrl() {
        return origin + "/?connect=1";
    }

    boolean allowsPage(String raw) {
        try {
            URI url = new URI(raw);
            return origin.getScheme().equalsIgnoreCase(url.getScheme())
                && origin.getHost().equalsIgnoreCase(url.getHost())
                && url.getRawUserInfo() == null
                && effectivePort(origin) == effectivePort(url);
        } catch (URISyntaxException e) {
            return false;
        }
    }

    boolean allowsResource(String raw) {
        return allowsPage(raw) || RELEASE_API.equals(raw) || LANOWATCH_RELEASE_API.equals(raw);
    }

    private static int effectivePort(URI value) {
        if (value.getPort() != -1) return value.getPort();
        return "https".equalsIgnoreCase(value.getScheme()) ? 443 : 80;
    }
}
