package rea.nodraw;

import android.graphics.BlendMode;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Mesh;
import android.graphics.NinePatch;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Picture;
import android.graphics.PorterDuff;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Region;
import android.graphics.fonts.Font;
import android.graphics.text.MeasuredText;

/**
 * The window Canvas in no-draw mode. Matrix, clip and save state reach the native canvas, so
 * View.draw, quickReject and getClipBounds behave as usual; draw calls and offscreen layers are
 * dropped unless {@link #draw} is set.
 */
final class NoDrawCanvas extends Canvas {
    static volatile boolean draw;

    @Override public void drawARGB(int a, int r, int g, int b) { if (draw) super.drawARGB(a, r, g, b); }
    @Override public void drawArc(float l, float t, float r, float b, float start, float sweep, boolean center, Paint p) { if (draw) super.drawArc(l, t, r, b, start, sweep, center, p); }
    @Override public void drawArc(RectF o, float start, float sweep, boolean center, Paint p) { if (draw) super.drawArc(o, start, sweep, center, p); }
    @Override public void drawBitmap(Bitmap bm, float l, float t, Paint p) { if (draw) super.drawBitmap(bm, l, t, p); }
    @Override public void drawBitmap(Bitmap bm, Matrix m, Paint p) { if (draw) super.drawBitmap(bm, m, p); }
    @Override public void drawBitmap(Bitmap bm, Rect src, Rect dst, Paint p) { if (draw) super.drawBitmap(bm, src, dst, p); }
    @Override public void drawBitmap(Bitmap bm, Rect src, RectF dst, Paint p) { if (draw) super.drawBitmap(bm, src, dst, p); }
    @Override public void drawBitmap(int[] c, int off, int stride, float x, float y, int w, int h, boolean alpha, Paint p) { if (draw) super.drawBitmap(c, off, stride, x, y, w, h, alpha, p); }
    @Override public void drawBitmap(int[] c, int off, int stride, int x, int y, int w, int h, boolean alpha, Paint p) { if (draw) super.drawBitmap(c, off, stride, x, y, w, h, alpha, p); }
    @Override public void drawBitmapMesh(Bitmap bm, int mw, int mh, float[] v, int vo, int[] c, int co, Paint p) { if (draw) super.drawBitmapMesh(bm, mw, mh, v, vo, c, co, p); }
    @Override public void drawCircle(float cx, float cy, float r, Paint p) { if (draw) super.drawCircle(cx, cy, r, p); }
    @Override public void drawColor(int c) { if (draw) super.drawColor(c); }
    @Override public void drawColor(int c, BlendMode m) { if (draw) super.drawColor(c, m); }
    @Override public void drawColor(int c, PorterDuff.Mode m) { if (draw) super.drawColor(c, m); }
    @Override public void drawColor(long c) { if (draw) super.drawColor(c); }
    @Override public void drawColor(long c, BlendMode m) { if (draw) super.drawColor(c, m); }
    @Override public void drawDoubleRoundRect(RectF o, float orx, float ory, RectF i, float irx, float iry, Paint p) { if (draw) super.drawDoubleRoundRect(o, orx, ory, i, irx, iry, p); }
    @Override public void drawDoubleRoundRect(RectF o, float[] or, RectF i, float[] ir, Paint p) { if (draw) super.drawDoubleRoundRect(o, or, i, ir, p); }
    @Override public void drawGlyphs(int[] ids, int io, float[] pos, int po, int n, Font f, Paint p) { if (draw) super.drawGlyphs(ids, io, pos, po, n, f, p); }
    @Override public void drawLine(float x0, float y0, float x1, float y1, Paint p) { if (draw) super.drawLine(x0, y0, x1, y1, p); }
    @Override public void drawLines(float[] pts, int off, int n, Paint p) { if (draw) super.drawLines(pts, off, n, p); }
    @Override public void drawLines(float[] pts, Paint p) { if (draw) super.drawLines(pts, p); }
    @Override public void drawMesh(Mesh mesh, BlendMode m, Paint p) { if (draw) super.drawMesh(mesh, m, p); }
    @Override public void drawOval(float l, float t, float r, float b, Paint p) { if (draw) super.drawOval(l, t, r, b, p); }
    @Override public void drawOval(RectF o, Paint p) { if (draw) super.drawOval(o, p); }
    @Override public void drawPaint(Paint p) { if (draw) super.drawPaint(p); }
    @Override public void drawPatch(NinePatch np, Rect dst, Paint p) { if (draw) super.drawPatch(np, dst, p); }
    @Override public void drawPatch(NinePatch np, RectF dst, Paint p) { if (draw) super.drawPatch(np, dst, p); }
    @Override public void drawPath(Path path, Paint p) { if (draw) super.drawPath(path, p); }
    @Override public void drawPicture(Picture pic) { if (draw) super.drawPicture(pic); }
    @Override public void drawPicture(Picture pic, Rect dst) { if (draw) super.drawPicture(pic, dst); }
    @Override public void drawPicture(Picture pic, RectF dst) { if (draw) super.drawPicture(pic, dst); }
    @Override public void drawPoint(float x, float y, Paint p) { if (draw) super.drawPoint(x, y, p); }
    @Override public void drawPoints(float[] pts, int off, int n, Paint p) { if (draw) super.drawPoints(pts, off, n, p); }
    @Override public void drawPoints(float[] pts, Paint p) { if (draw) super.drawPoints(pts, p); }
    @Override public void drawPosText(String s, float[] pos, Paint p) { if (draw) super.drawPosText(s, pos, p); }
    @Override public void drawPosText(char[] s, int i, int n, float[] pos, Paint p) { if (draw) super.drawPosText(s, i, n, pos, p); }
    @Override public void drawRGB(int r, int g, int b) { if (draw) super.drawRGB(r, g, b); }
    @Override public void drawRect(float l, float t, float r, float b, Paint p) { if (draw) super.drawRect(l, t, r, b, p); }
    @Override public void drawRect(Rect x, Paint p) { if (draw) super.drawRect(x, p); }
    @Override public void drawRect(RectF x, Paint p) { if (draw) super.drawRect(x, p); }
    @Override public void drawRegion(Region rg, Paint p) { if (draw) super.drawRegion(rg, p); }
    @Override public void drawRoundRect(float l, float t, float r, float b, float rx, float ry, Paint p) { if (draw) super.drawRoundRect(l, t, r, b, rx, ry, p); }
    @Override public void drawRoundRect(RectF x, float rx, float ry, Paint p) { if (draw) super.drawRoundRect(x, rx, ry, p); }
    @Override public void drawText(CharSequence s, int a, int b, float x, float y, Paint p) { if (draw) super.drawText(s, a, b, x, y, p); }
    @Override public void drawText(String s, float x, float y, Paint p) { if (draw) super.drawText(s, x, y, p); }
    @Override public void drawText(String s, int a, int b, float x, float y, Paint p) { if (draw) super.drawText(s, a, b, x, y, p); }
    @Override public void drawText(char[] s, int i, int n, float x, float y, Paint p) { if (draw) super.drawText(s, i, n, x, y, p); }
    @Override public void drawTextOnPath(String s, Path path, float h, float v, Paint p) { if (draw) super.drawTextOnPath(s, path, h, v, p); }
    @Override public void drawTextOnPath(char[] s, int i, int n, Path path, float h, float v, Paint p) { if (draw) super.drawTextOnPath(s, i, n, path, h, v, p); }
    @Override public void drawTextRun(MeasuredText t, int a, int b, int ca, int cb, float x, float y, boolean rtl, Paint p) { if (draw) super.drawTextRun(t, a, b, ca, cb, x, y, rtl, p); }
    @Override public void drawTextRun(CharSequence s, int a, int b, int ca, int cb, float x, float y, boolean rtl, Paint p) { if (draw) super.drawTextRun(s, a, b, ca, cb, x, y, rtl, p); }
    @Override public void drawTextRun(char[] s, int i, int n, int ci, int cn, float x, float y, boolean rtl, Paint p) { if (draw) super.drawTextRun(s, i, n, ci, cn, x, y, rtl, p); }
    @Override public void drawVertices(Canvas.VertexMode mode, int vc, float[] v, int vo, float[] t, int to, int[] c, int co, short[] idx, int io, int ic, Paint p) { if (draw) super.drawVertices(mode, vc, v, vo, t, to, c, co, idx, io, ic, p); }
    @Override public int saveLayer(RectF b, Paint p) { return draw ? super.saveLayer(b, p) : save(); }
    @Override public int saveLayer(RectF b, Paint p, int flags) { return draw ? super.saveLayer(b, p, flags) : save(); }
    @Override public int saveLayer(float l, float t, float r, float b, Paint p) { return draw ? super.saveLayer(l, t, r, b, p) : save(); }
    @Override public int saveLayer(float l, float t, float r, float b, Paint p, int flags) { return draw ? super.saveLayer(l, t, r, b, p, flags) : save(); }
    @Override public int saveLayerAlpha(RectF b, int alpha) { return draw ? super.saveLayerAlpha(b, alpha) : save(); }
    @Override public int saveLayerAlpha(RectF b, int alpha, int flags) { return draw ? super.saveLayerAlpha(b, alpha, flags) : save(); }
    @Override public int saveLayerAlpha(float l, float t, float r, float b, int alpha) { return draw ? super.saveLayerAlpha(l, t, r, b, alpha) : save(); }
    @Override public int saveLayerAlpha(float l, float t, float r, float b, int alpha, int flags) { return draw ? super.saveLayerAlpha(l, t, r, b, alpha, flags) : save(); }
}
