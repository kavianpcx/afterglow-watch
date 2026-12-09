package org.afterglowwatch.client;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.text.InputFilter;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.ServiceWorkerController;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final int PICK_VIDEO = 1101;
    private static final String LAST_URL = "last_server_addr";
    private static final String RELEASES = "https://github.com/kavianpcx/lanowatch/releases";
    private static final String LEGACY_RELEASES = "https://github.com/kavianpcx/afterglow-watch/releases";
    private static final int BASE = 0xff151118, PANEL = 0xff211a24, BORDER = 0xff4b394e;
    private static final int TEXT = 0xfffcf6f7, MUTED = 0xffd0bcc8, ACCENT = 0xffff5966;
    private FrameLayout root, body;
    private LinearLayout shell, bar;
    private TextView status, hint;
    private EditText server, nickname;
    private Button switchServer, copyServer;
    private WebView web;
    private ServerAddress address;
    private ValueCallback<Uri[]> pending;
    private View videoFullscreen;
    private WebChromeClient.CustomViewCallback closeFullscreen;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        root = new FrameLayout(this);
        root.setBackgroundColor(BASE);
        shell = column();
        root.addView(shell, new FrameLayout.LayoutParams(-1,-1));
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            shell.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets edges = insets.getInsets(
                    WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return insets;
            });
        }
        setContentView(root);
        bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(16),dp(8),dp(16),dp(6));
        bar.setBackgroundColor(BASE);
        TextView brand = text("▶  Lanowatch",19,TEXT,true);
        bar.addView(brand,new LinearLayout.LayoutParams(0,dp(48),1));
        brand.setGravity(Gravity.CENTER_VERTICAL);
        brand.setSingleLine(true);brand.setEllipsize(TextUtils.TruncateAt.END);
        copyServer=button("Copy URL",false);
        copyServer.setContentDescription("Copy connected server URL");
        copyServer.setOnClickListener(v->copyServerAddress());
        LinearLayout.LayoutParams copySize=new LinearLayout.LayoutParams(-2,dp(48));
        copySize.setMarginStart(dp(6));copySize.setMarginEnd(dp(6));
        bar.addView(copyServer,copySize);
        switchServer = button("Switch server", false);
        switchServer.setContentDescription("Switch server");
        switchServer.setOnClickListener(v -> showConnect(null));
        bar.addView(switchServer, new LinearLayout.LayoutParams(-2,dp(48)));
        shell.addView(bar,new LinearLayout.LayoutParams(-1,-2));
        View line = new View(this); line.setBackgroundColor(BORDER);
        shell.addView(line,new LinearLayout.LayoutParams(-1,dp(1)));
        status = text("",13,MUTED,false);
        status.setVisibility(View.GONE);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        status.setPadding(dp(16),dp(8),dp(16),dp(8));
        shell.addView(status,new LinearLayout.LayoutParams(-1,-2));
        body = new FrameLayout(this);
        shell.addView(body,new LinearLayout.LayoutParams(-1,0,1.0f));
        showConnect(null);
    }

    private int dp(float px) { return Math.round(px*getResources().getDisplayMetrics().density); }
    private LinearLayout column() { LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l; }
    private TextView text(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this); t.setText(value); t.setTextSize(size); t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }
    private GradientDrawable box(int bg, int stroke, int radius) {
        GradientDrawable d=new GradientDrawable();d.setColor(bg);d.setCornerRadius(dp(radius));d.setStroke(dp(1),stroke);return d;
    }
    private Button button(String value, boolean primary) {
        Button b = new Button(this);b.setText(value);b.setAllCaps(false);b.setTextColor(primary?Color.WHITE:TEXT);
        b.setPadding(dp(14),0,dp(14),0);b.setMinHeight(dp(48));
        b.setBackground(new android.graphics.drawable.RippleDrawable(
            ColorStateList.valueOf(0x40ffffff),
            box(primary?0xffa52f46:PANEL,primary?0xffdf5965:BORDER,10),null));
        return b;
    }
    private void stacked(LinearLayout layout, View child, int top, int height) {
        LinearLayout.LayoutParams sizes = new LinearLayout.LayoutParams(-1,height<0?height:dp(height));
        sizes.topMargin=dp(top);layout.addView(child,sizes);
    }

    private void showConnect(String error) {
        endFullscreen();
        disposeWeb();
        switchServer.setVisibility(View.GONE);copyServer.setVisibility(View.GONE);
        status.setVisibility(View.GONE);
        body.removeAllViews();
        ScrollView scroll=new ScrollView(this);
        scroll.setFillViewport(true);
        body.addView(scroll,new FrameLayout.LayoutParams(-1,-1));
        LinearLayout layout=column();layout.setPadding(dp(22),dp(28),dp(22),dp(24));
        scroll.addView(layout,new ScrollView.LayoutParams(-1,-1));
        TextView label=text("•  PRIVATE CINEMA",12,ACCENT,true);label.setLetterSpacing(0.13f);
        stacked(layout,label,0,-2);
        stacked(layout,text("Movie night, together.",34,TEXT,true),8,-2);
        TextView copy=text("Paste the address printed by your Lanowatch server or sent by a friend. Direct mode joins without a room code. A Shared server lets you create a room or enter its code.",16,MUTED,false);
        copy.setLineSpacing(dp(2),1);
        stacked(layout,copy,10,-2);
        LinearLayout card=column();card.setPadding(dp(16),dp(14),dp(16),dp(16));card.setBackground(box(PANEL,BORDER,16));
        stacked(layout,card,24,-2);
        TextView editLabel=text("Server address",14,TEXT,true);stacked(card,editLabel,0,-2);
        server=new EditText(this);
        server.setId(View.generateViewId());editLabel.setLabelFor(server.getId());
        server.setSingleLine(true);server.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_VARIATION_URI);
        server.setImeOptions(EditorInfo.IME_ACTION_GO);
        server.setTextColor(TEXT);server.setHintTextColor(MUTED);
        server.setHint("https://watch.example.com");
        server.setPadding(dp(12),0,dp(12),0);
        server.setBackground(box(BASE,BORDER,9));
        server.setText(getPreferences(MODE_PRIVATE).getString(LAST_URL,""));
        stacked(card,server,8,52);
        TextView nickLabel=text("Nickname (optional)",14,TEXT,true);stacked(card,nickLabel,12,-2);
        nickname=new EditText(this);
        nickname.setId(View.generateViewId());nickLabel.setLabelFor(nickname.getId());
        nickname.setSingleLine(true);nickname.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        nickname.setFilters(new InputFilter[]{new InputFilter.LengthFilter(32)});
        nickname.setImeOptions(EditorInfo.IME_ACTION_GO);
        nickname.setTextColor(TEXT);nickname.setHintTextColor(MUTED);
        nickname.setHint("Pick a display name");nickname.setPadding(dp(12),0,dp(12),0);nickname.setBackground(box(BASE,BORDER,9));
        stacked(card,nickname,8,50);
        Button connect=button("Connect to server  →", true);stacked(card,connect,10,50);
        connect.setOnClickListener(v->validateConnect());
        TextView.OnEditorActionListener keyboardGo=(v,action,event)->{
            if(action==EditorInfo.IME_ACTION_GO){validateConnect();return true;}return false;
        };
        server.setOnEditorActionListener(keyboardGo);nickname.setOnEditorActionListener(keyboardGo);
        hint=text("",14,0xffffa3ae,false);hint.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        stacked(card,hint,8,-2);
        showConnectError(error);
        stacked(layout,text("Use HTTPS over the internet. A private IP with HTTP is suitable only on a trusted local network.",13,MUTED,false),16,-2);
    }

    private void showConnectError(String error) {
        hint.setText(error==null?"":error);
        hint.setVisibility(error==null?View.GONE:View.VISIBLE);
    }

    private void validateConnect() {
        ServerAddress next;
        try { next=ServerAddress.parse(server.getText().toString()); }
        catch(IllegalArgumentException ex){showConnectError(ex.getMessage());server.requestFocus();return;}
        if(next.localHttp){
            new AlertDialog.Builder(this).setTitle("Connect over local HTTP?")
                .setMessage("HTTP does not encrypt this movie or chat. Continue only if this is your own trusted local network and you recognize the server.")
                .setNegativeButton("Cancel",null).setPositiveButton("Connect",(d,w)->open(next)).show();
        } else open(next);
    }

    private void open(ServerAddress destination) {
        ((InputMethodManager)getSystemService(INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(server.getWindowToken(),0);
        address=destination;
        getPreferences(MODE_PRIVATE).edit().putString(LAST_URL,address.origin.toString()).apply();
        body.removeAllViews();switchServer.setVisibility(View.VISIBLE);copyServer.setVisibility(View.VISIBLE);
        status.setText("Connecting to " + address.origin.getHost() + "…");status.setVisibility(View.VISIBLE);
        WebView view=new WebView(this);
        web=view;
        view.setBackgroundColor(BASE);
        view.setWebViewClient(new RoomWebClient(destination));
        view.setWebChromeClient(new RoomChromeClient(destination));
        WebSettings settings=view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true); // Required for a user-selected Storage Access Framework document.
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMediaPlaybackRequiresUserGesture(true);
        settings.setSafeBrowsingEnabled(true);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view,false);
        body.addView(view,new FrameLayout.LayoutParams(-1,-1));
        String name=nickname.getText().toString().trim();
        view.loadUrl(destination.launchUrl()+(name.isEmpty()?"":"#name="+Uri.encode(name)));
    }

    private void copyServerAddress() {
        if(address==null)return;
        ClipboardManager clipboard=(ClipboardManager)getSystemService(CLIPBOARD_SERVICE);
        if(clipboard==null)return;
        clipboard.setPrimaryClip(ClipData.newPlainText("Lanowatch server",address.origin.toString()));
        if(Build.VERSION.SDK_INT<33)Toast.makeText(this,"Server URL copied",Toast.LENGTH_SHORT).show();
    }

    private static boolean releasePage(String url, String releases) {
        return url.equals(releases) || url.matches(java.util.regex.Pattern.quote(releases) + "/tag/v[0-9]+\\.[0-9]+\\.[0-9]+");
    }

    private final class RoomWebClient extends WebViewClient {
        private final ServerAddress target;
        RoomWebClient(ServerAddress target){this.target=target;}
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String url=request.getUrl().toString();
            if(target.allowsPage(url)) return false;
            if(request.isForMainFrame() && request.hasGesture()
                    && (releasePage(url,RELEASES) || releasePage(url,LEGACY_RELEASES))){
                new AlertDialog.Builder(MainActivity.this).setTitle("Open GitHub releases?")
                    .setMessage("This opens the official release page outside Lanowatch.")
                    .setNegativeButton("Cancel",null).setPositiveButton("Open",(d,b)->{
                        try {startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(url)));}
                        catch(ActivityNotFoundException ignored){}
                    }).show();
            }
            return true;
        }
        @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return target.allowsResource(request.getUrl().toString()) ? null :
                new WebResourceResponse("text/plain","UTF-8",403,"Blocked",
                    Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));
        }
        @Override public void onPageFinished(WebView view,String url) {
            if(web==view && target.allowsPage(url)) status.setVisibility(View.GONE);
        }
        @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error) {
            if(web==view && request.isForMainFrame()) {
                view.post(()->{if(web==view)showConnect("Couldn't reach that server. Check the URL and confirm the server is running.");});
            }
        }
        @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,SslError error) {
            handler.cancel();
            view.post(()->{if(web==view)showConnect("The server certificate isn’t trusted. Fix HTTPS on the server before reconnecting.");});
        }
        @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,WebResourceResponse response) {
            if(web==view && request.isForMainFrame()){
                int code=response.getStatusCode();
                view.post(()->{if(web==view)showConnect("The server returned HTTP "+code+". Ask the operator to check the Lanowatch address.");});
            }
        }
    }

    private final class RoomChromeClient extends WebChromeClient {
        private final ServerAddress target;
        RoomChromeClient(ServerAddress target){this.target=target;}
        @Override public void onPermissionRequest(PermissionRequest request){request.deny();}
        @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,
                                                    FileChooserParams params) {
            if(web!=view || view.getUrl()==null || !target.allowsPage(view.getUrl())
                    || params.getMode()!=FileChooserParams.MODE_OPEN) {
                callback.onReceiveValue(null);
                return true;
            }
            cancelPicker();
            pending=callback;
            Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            open.setType("*/*");open.addCategory(Intent.CATEGORY_OPENABLE);
            open.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try {startActivityForResult(open,PICK_VIDEO);} catch(ActivityNotFoundException ex){cancelPicker();}
            return true;
        }
        @Override public void onShowCustomView(View view,CustomViewCallback callback) {
            if(videoFullscreen!=null){callback.onCustomViewHidden();return;}
            videoFullscreen=view;closeFullscreen=callback;
            shell.setVisibility(View.GONE);
            root.addView(view,new FrameLayout.LayoutParams(-1,-1));
            if(Build.VERSION.SDK_INT>=30){
                WindowInsetsController c=getWindow().getInsetsController();
                if(c!=null){c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);c.hide(WindowInsets.Type.systemBars());}
            } else getWindow().getDecorView().setSystemUiVisibility(5894);
        }
        @Override public void onHideCustomView(){endFullscreen();}
    }

    private void endFullscreen() {
        if(videoFullscreen==null)return;
        root.removeView(videoFullscreen);videoFullscreen=null;shell.setVisibility(View.VISIBLE);
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController c=getWindow().getInsetsController();
            if(c!=null)c.show(WindowInsets.Type.systemBars());
        } else getWindow().getDecorView().setSystemUiVisibility(0);
        if(closeFullscreen!=null){WebChromeClient.CustomViewCallback c=closeFullscreen;closeFullscreen=null;c.onCustomViewHidden();}
    }

    @Override protected void onActivityResult(int requestCode,int resultCode,Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if(requestCode!=PICK_VIDEO || pending==null)return;
        ValueCallback<Uri[]> finish=pending;pending=null;
        Uri uri=resultCode==RESULT_OK && data!=null && data.getClipData()==null ? data.getData() : null;
        finish.onReceiveValue(uri!=null && "content".equals(uri.getScheme())?new Uri[]{uri}:null);
    }

    private void cancelPicker() {
        if(pending!=null){ValueCallback<Uri[]> v=pending;pending=null;v.onReceiveValue(null);}
    }
    private void disposeWeb() {
        cancelPicker();
        if(web==null)return;
        WebView view=web;web=null;address=null;
        view.stopLoading();
        if(view.getParent() instanceof ViewGroup)((ViewGroup)view.getParent()).removeView(view);
        view.destroy();
    }
    @Override public void onBackPressed() {
        if(videoFullscreen!=null)endFullscreen();
        else if(web!=null)showConnect(null);
        else super.onBackPressed();
    }
    @Override protected void onResume(){super.onResume();if(web!=null)web.onResume();}
    @Override protected void onPause(){if(web!=null)web.onPause();super.onPause();}
    @Override protected void onDestroy(){endFullscreen();disposeWeb();super.onDestroy();}
}
