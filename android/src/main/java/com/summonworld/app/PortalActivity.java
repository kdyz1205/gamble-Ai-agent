package com.summonworld.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Button;
import android.widget.TextView;

import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;

import java.util.Arrays;

public final class PortalActivity extends Activity {
    private static final String HOME = "/app";
    private static final String CREATE = "/app/create";
    private static final String EVIDENCE = "/app/evidence";
    private String destination = HOME;
    private int error;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        setContentView(R.layout.portal);
        findViewById(R.id.open).setOnClickListener(view -> open(destination));
        findViewById(R.id.create).setOnClickListener(view -> open(CREATE));
        findViewById(R.id.evidence).setOnClickListener(view -> open(EVIDENCE));

        if (state != null) {
            destination = route(state.getString("destination"));
            if (state.getInt("error") != 0) showError(state.getInt("error"));
            return;
        }
        Context context = getApplicationContext();
        new Thread(() -> installShortcuts(context), "SummonShortcuts").start();
        // Never forward untrusted data, extras or callback URLs to the browser.
        open(route(getIntent().getAction()));
    }

    private static void installShortcuts(Context context) {
        ShortcutManager shortcuts = context.getSystemService(ShortcutManager.class);
        if (shortcuts != null && shortcuts.getDynamicShortcuts().isEmpty()
                && !shortcuts.isRateLimitingActive()) {
            shortcuts.setDynamicShortcuts(Arrays.asList(
                shortcut(context, CREATE, R.string.create), shortcut(context, EVIDENCE, R.string.evidence)));
        }
    }

    private static ShortcutInfo shortcut(Context context, String action, int title) {
        return new ShortcutInfo.Builder(context, action)
            .setShortLabel(context.getString(title))
            .setIcon(Icon.createWithResource(context, R.drawable.app_icon))
            .setIntent(new Intent(context, PortalActivity.class).setAction(action))
            .build();
    }

    private String route(String action) {
        if (CREATE.equals(action)) return CREATE;
        if (EVIDENCE.equals(action)) return EVIDENCE;
        return HOME;
    }

    private void showError(int title) {
        error = title;
        ((TextView) findViewById(R.id.title)).setText(title);
        ((TextView) findViewById(R.id.description)).setText(
            title == R.string.offline ? R.string.reconnect : R.string.enable_browser);
        ((Button) findViewById(R.id.open)).setText(R.string.retry);
    }

    private void open(String path) {
        destination = path;
        ConnectivityManager manager = getSystemService(ConnectivityManager.class);
        NetworkCapabilities network = manager.getNetworkCapabilities(manager.getActiveNetwork());
        if (network == null || !network.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            showError(R.string.offline);
            return;
        }

        // The system browser owns OAuth, file selection, origin-scoped camera/mic prompts,
        // external navigation and Back. Returning here never auto-reopens the browser.
        CustomTabColorSchemeParams colors = new CustomTabColorSchemeParams.Builder()
            .setToolbarColor(Color.rgb(255, 248, 242)).build();
        CustomTabsIntent tab = new CustomTabsIntent.Builder()
            .setColorScheme(CustomTabsIntent.COLOR_SCHEME_LIGHT)
            .setDefaultColorSchemeParams(colors)
            .setShowTitle(true)
            .build();
        try {
            tab.launchUrl(this, Uri.parse("https://summoner.world" + path));
            error = 0;
            destination = HOME;
            ((TextView) findViewById(R.id.title)).setText(R.string.welcome);
            ((TextView) findViewById(R.id.description)).setText(R.string.summary);
            ((Button) findViewById(R.id.open)).setText(R.string.open);
        } catch (ActivityNotFoundException | SecurityException missingBrowser) {
            showError(R.string.need_browser);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        state.putString("destination", destination);
        state.putInt("error", error);
        super.onSaveInstanceState(state);
    }
}
