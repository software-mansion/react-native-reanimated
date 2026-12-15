package rea.nodraw;

import android.os.Handler;
import android.os.Looper;
import android.view.Choreographer;
import android.view.Surface;
import android.view.View;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Runs before com.droidsim.Bootstrap in the apksim engine. Gives every window's Surface a
 * NoDrawCanvas, so ViewRootImpl.drawSoftware still locks, traverses View.draw and posts a buffer,
 * but nothing is rasterized. Optional control port ($NODRAW_PORT, one command per line):
 * "draw" redraws every window for real and keeps drawing (for screenshots), "nodraw" stops again.
 */
public final class Main {
    static Handler ui;

    public static void main(String[] args) throws Throwable {
        Thread installer = new Thread(Main::installWhenLooperReady, "rea-nodraw");
        installer.setDaemon(true);
        installer.start();
        String port = System.getenv("NODRAW_PORT");
        if (port != null) {
            Thread server = new Thread(() -> serve(Integer.parseInt(port)), "rea-nodraw-ctl");
            server.setDaemon(true);
            server.start();
        }
        Class.forName("com.droidsim.Bootstrap").getMethod("main", String[].class).invoke(null, (Object) args);
    }

    static void installWhenLooperReady() {
        try {
            while (Looper.getMainLooper() == null) Thread.sleep(5);
            ui = new Handler(Looper.getMainLooper());
            ui.post(Main::install);
        } catch (Throwable e) {
            System.err.println("rea-nodraw: " + e);
        }
    }

    /** Replaces WindowManagerGlobal.mRoots with a list that patches each ViewRootImpl as it is added. */
    static void install() {
        try {
            Class<?> wmg = Class.forName("android.view.WindowManagerGlobal");
            Object global = wmg.getMethod("getInstance").invoke(null);
            Field rootsField = field(wmg, "mRoots");
            Object lock = field(wmg, "mLock").get(global);
            synchronized (lock) {
                @SuppressWarnings("unchecked")
                ArrayList<Object> old = (ArrayList<Object>) rootsField.get(global);
                ArrayList<Object> roots = new ArrayList<Object>() {
                    @Override public boolean add(Object root) {
                        patch(root);
                        return super.add(root);
                    }
                };
                for (Object root : old) {
                    patch(root);
                    roots.add(root);
                }
                rootsField.set(global, roots);
            }
            System.err.println("rea-nodraw: installed");
        } catch (Throwable e) {
            System.err.println("rea-nodraw: install failed: " + e);
        }
    }

    static void patch(Object root) {
        try {
            Surface surface = (Surface) field(Class.forName("android.view.ViewRootImpl"), "mSurface").get(root);
            field(Surface.class, "mCanvas").set(surface, new NoDrawCanvas());
        } catch (Throwable e) {
            System.err.println("rea-nodraw: patch failed: " + e);
        }
    }

    static Field field(Class<?> c, String name) throws NoSuchFieldException {
        Field f = c.getDeclaredField(name);
        f.setAccessible(true);
        return f;
    }

    static void serve(int port) {
        try (ServerSocket ss = new ServerSocket(port, 4, InetAddress.getByName("127.0.0.1"))) {
            System.err.println("rea-nodraw: control on 127.0.0.1:" + port);
            while (true) {
                try (Socket s = ss.accept()) {
                    BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                    OutputStream out = s.getOutputStream();
                    String line;
                    while ((line = in.readLine()) != null) {
                        String reply = command(line.trim());
                        out.write((reply + "\n").getBytes(StandardCharsets.UTF_8));
                        out.flush();
                    }
                } catch (Throwable e) {
                    System.err.println("rea-nodraw: session: " + e);
                }
            }
        } catch (Throwable e) {
            System.err.println("rea-nodraw: control port " + port + ": " + e);
        }
    }

    static String command(String cmd) throws Exception {
        switch (cmd) {
            case "draw":
                NoDrawCanvas.draw = true;
                return redrawAll() ? "drawn" : "timeout";
            case "nodraw":
                NoDrawCanvas.draw = false;
                return "ok";
            default:
                return "unknown " + cmd;
        }
    }

    /** Invalidates every root and returns after the second frame callback, when the redraw has been posted. */
    static boolean redrawAll() throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        ui.post(() -> {
            for (View v : rootViews()) v.invalidate();
            Choreographer.getInstance().postFrameCallback(t ->
                    Choreographer.getInstance().postFrameCallback(t2 -> done.countDown()));
        });
        return done.await(5, TimeUnit.SECONDS);
    }

    static ArrayList<View> rootViews() {
        ArrayList<View> views = new ArrayList<>();
        try {
            Class<?> wmg = Class.forName("android.view.WindowManagerGlobal");
            Object global = wmg.getMethod("getInstance").invoke(null);
            @SuppressWarnings("unchecked")
            ArrayList<View> list = (ArrayList<View>) field(wmg, "mViews").get(global);
            views.addAll(list);
        } catch (Throwable e) {
            System.err.println("rea-nodraw: views: " + e);
        }
        return views;
    }
}
