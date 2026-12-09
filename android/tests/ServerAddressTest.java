package org.afterglowwatch.client;

public final class ServerAddressTest {
    private static void same(String expected, String actual) {
        if (!expected.equals(actual)) throw new AssertionError(expected + " != " + actual);
    }
    private static void check(boolean yes) {
        if (!yes) throw new AssertionError();
    }
    private static void reject(String url) {
        try { ServerAddress.parse(url); }
        catch (IllegalArgumentException ex) { return; }
        throw new AssertionError("Unexpectedly accepted " + url);
    }
    public static void main(String[] args) {
        ServerAddress server = ServerAddress.parse(" HTTPS://WATCH.Example.COM:443/ ");
        same("https://watch.example.com/?connect=1", server.launchUrl());
        check(server.allowsPage("https://watch.example.com:443/api/connect"));
        check(!server.allowsPage("http://watch.example.com/"));
        check(!server.allowsPage("https://watch.example.com:8443/"));
        check(!server.allowsPage("https://alice@watch.example.com/"));
        check(!server.allowsPage("https://watch.example.com.other.invalid/"));
        check(server.allowsResource("https://api.github.com/repos/kavianpcx/afterglow-watch/releases/latest"));
        check(!server.allowsPage("https://api.github.com/repos/kavianpcx/afterglow-watch/releases/latest"));
        check(server.allowsResource("https://api.github.com/repos/kavianpcx/lanowatch/releases/latest"));
        check(!server.allowsPage("https://api.github.com/repos/kavianpcx/lanowatch/releases/latest"));
        same("https://192.168.1.25:8443/?connect=1", ServerAddress.parse("192.168.1.25:8443").launchUrl());
        same("http://10.0.2.2:8080/?connect=1", ServerAddress.parse("http://10.0.2.2:8080/").launchUrl());
        same("http://[::1]:8080/?connect=1", ServerAddress.parse("http://[::1]:8080/").launchUrl());
        check(ServerAddress.parse("http://172.31.9.4").localHttp);
        check(ServerAddress.parse("http://192.168.19.4").localHttp);
        for (String invalid : new String[] {
            "", "file:///tmp", "ftp://watch.example.com", "javascript:alert(1)",
            "https://alice:password@watch.example.com", "https://watch.example.com?room=ABC",
            "https://watch.example.com:0", "https://watch.example.com:65536",
            "https://watch.example.com:", "https://watch.example.com/path",
            "https://watch.example.com/#room", "http://8.8.8.8:8080",
            "http://172.32.0.1", "http://0177.0.0.1", "http://192.168.1.256",
            "http://watch.example.com", "http://192.168.1.1.other.invalid",
            "https://watch.example.com\\@other.invalid/"
        }) reject(invalid);
        System.out.println("Android server URL acceptance, LAN boundaries, credential rejection, and origin rules passed.");
    }
}
