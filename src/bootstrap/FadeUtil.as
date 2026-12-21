import flash.display.BitmapData;

class FadeUtil {
    static var __fadeIv;
    static var __fadeClip;
    static var __fadeBmp;
    // Native fade: snapshot old frame, crossfade to new screen over ~350ms,
    // masked to off+on rects (title bar / bezel stay live, as in the car).
    static function doTransition(values) {
        
        try {
            if (FadeUtil.__fadeIv) { clearInterval(FadeUtil.__fadeIv); FadeUtil.__fadeIv = null; }
            if (FadeUtil.__fadeClip) { FadeUtil.__fadeClip.removeMovieClip(); FadeUtil.__fadeClip = null; }
            if (FadeUtil.__fadeBmp) { FadeUtil.__fadeBmp.dispose(); FadeUtil.__fadeBmp = null; }
            var bmp = new BitmapData(800, 480, false, 0);
            bmp.draw(Bootstrap.appClip);
            FadeUtil.__fadeBmp = bmp;
            var clip = Bootstrap.rootMc.createEmptyMovieClip("fadeClip", 5000);
            FadeUtil.__fadeClip = clip;
            clip.attachBitmap(bmp, 0);
            // mask = union of off rects (values[0..7]) + on rects (values[8..15]).
            // Each rect gets its OWN beginFill/endFill: off-primary and
            // on-primary are the identical rect (0,57,800,368), and drawing
            // it twice in one fill cancels under even-odd fill rules —
            // the fade then only showed in the corner boxes .
            var mask = Bootstrap.rootMc.createEmptyMovieClip("fadeMask", 5001);
            var any = false;
            for (var i = 0; i + 3 < values.length && i < 16; i += 4) {
                var x = Number(values[i]), y = Number(values[i+1]);
                var w = Number(values[i+2]), h = Number(values[i+3]);
                if (w > 0 && h > 0) { any = true;
                    mask.beginFill(0xFFFFFF, 100);
                    mask.moveTo(x, y); mask.lineTo(x + w, y);
                    mask.lineTo(x + w, y + h); mask.lineTo(x, y + h); mask.lineTo(x, y);
                    mask.endFill(); }
            }
            if (any) clip.setMask(mask); else mask.removeMovieClip();
            clip._alpha = 100;
            clip.enabled = false; // taps pass through fade, as in car
            var steps = 0;
            FadeUtil.__fadeIv = setInterval(function() {
                steps++;
                if (steps <= 2) return; // ~66ms: let grant+swap land under snapshot
                clip._alpha = Math.max(0, 100 - (steps - 2) * 10);
                if (clip._alpha <= 0) {
                    clearInterval(FadeUtil.__fadeIv); FadeUtil.__fadeIv = null;
                    clip.removeMovieClip(); mask.removeMovieClip();
                    bmp.dispose(); FadeUtil.__fadeClip = null; FadeUtil.__fadeBmp = null;
                }
            }, 33);
        } catch (e) {  }
    }
}
