"""Shared look for the phone setup pages the gateway serves (pair, paired, approval).

Matches the phone app's launcher (dayshirube-mobile www/launcher.css): drifting blue, teal and violet
light, glass fields and a gradient button. Plain CSS and markup only: the pages work without scripts.
Motion is decoration; prefers-reduced-motion turns it off.
"""

CSS = """:root{--bg:#f2f4fb;--ink:#13162b;--ink-2:#5d6380;--line:rgba(24,34,90,.12);--glass:rgba(255,255,255,.72);
--blob:.38;--critical:#c62828;--chrome:#f5f5f2;--blue:#2f7cf6;--teal:#17c3b2;--violet:#7c5cf5;
--grad:linear-gradient(125deg,var(--teal),var(--blue) 48%,var(--violet));
--spring:cubic-bezier(.2,.9,.25,1.15);--ease:cubic-bezier(.25,.8,.25,1);
font-family:-apple-system,"Hiragino Sans","Noto Sans JP",system-ui,sans-serif;-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
@media(prefers-color-scheme:dark){:root{--bg:#060a1d;--ink:#eef1ff;--ink-2:#9ba5cc;--line:rgba(255,255,255,.12);
--glass:rgba(255,255,255,.06);--blob:.6;--critical:#ff7b7b;--chrome:#1c1c1f}}
*{box-sizing:border-box}html{background:var(--bg)}
body{margin:0;min-height:100vh;min-height:100dvh;font-size:16px;line-height:1.6;color:var(--ink);background:var(--bg);overflow-x:hidden;
padding:calc(env(safe-area-inset-top) + 44px) 22px calc(env(safe-area-inset-bottom) + 24px)}
.aurora{position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:0}
.aurora i{position:absolute;width:70vmax;height:70vmax;border-radius:50%;filter:blur(70px);opacity:var(--blob)}
.aurora i:nth-child(1){background:var(--blue);top:-38vmax;left:-22vmax;animation:sl-d1 19s ease-in-out infinite alternate}
.aurora i:nth-child(2){background:var(--teal);top:4vmax;right:-44vmax;opacity:calc(var(--blob)*.7);animation:sl-d2 23s ease-in-out infinite alternate}
.aurora i:nth-child(3){background:var(--violet);bottom:-46vmax;left:-10vmax;opacity:calc(var(--blob)*.75);animation:sl-d3 27s ease-in-out infinite alternate}
.aurora::after{content:"";position:absolute;inset:0 0 auto;height:120px;background:linear-gradient(var(--chrome),transparent)}
@keyframes sl-d1{to{transform:translate(14vmax,10vmax) scale(1.12)}}
@keyframes sl-d2{to{transform:translate(-16vmax,14vmax) scale(.9)}}
@keyframes sl-d3{to{transform:translate(12vmax,-12vmax) scale(1.1)}}
main{position:relative;z-index:1;max-width:400px;margin:0 auto;text-align:center}
.hero{position:relative;width:76px;height:76px;margin:0 auto 20px;animation:sl-pop .8s var(--spring) both}
.hero::before{content:"";position:absolute;inset:-16px;border-radius:34px;background:var(--grad);filter:blur(24px);opacity:.45;animation:sl-breathe 3.6s ease-in-out infinite}
.hero span{position:relative;display:grid;place-items:center;width:100%;height:100%;border-radius:22px;color:#fff;
background:linear-gradient(135deg,#3b8cff,#7c5cf5);box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 14px 30px -14px rgba(20,40,140,.9);animation:sl-float 6s ease-in-out 1s infinite}
.hero svg{width:40px;height:40px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
@keyframes sl-pop{from{opacity:0;transform:scale(.55) translateY(12px);filter:blur(8px)}}
@keyframes sl-float{50%{transform:translateY(-4px)}}
@keyframes sl-breathe{50%{opacity:.75;transform:scale(1.08)}}
@keyframes sl-rise{from{opacity:0;transform:translateY(10px);filter:blur(4px)}}
h1{font-size:26px;font-weight:750;letter-spacing:-.02em;line-height:1.35;text-wrap:balance;margin:0 0 6px;animation:sl-rise .7s var(--ease) .1s both}
@media(prefers-color-scheme:dark){h1{background:linear-gradient(180deg,#fff 30%,#b8c6ff);-webkit-background-clip:text;background-clip:text;color:transparent}}
p{color:var(--ink-2);font-size:14px;margin:0 0 18px;text-wrap:pretty;animation:sl-rise .7s var(--ease) .18s both}
form{display:flex;flex-direction:column;gap:14px;text-align:left;animation:sl-rise .7s var(--ease) .26s both}
label{display:flex;flex-direction:column;gap:6px;font-size:13px;font-weight:600;color:var(--ink-2)}
input{width:100%;font:inherit;font-size:17px;font-weight:500;padding:13px 15px;border-radius:16px;outline:none;color:var(--ink);
border:1.5px solid var(--line);background:var(--glass);-webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);
transition:border-color .2s var(--ease),box-shadow .2s var(--ease)}
input:focus{border-color:var(--blue);box-shadow:0 0 0 4px rgba(47,124,246,.18)}
#code{text-align:center;font:700 26px/1.3 ui-monospace,"SF Mono",Menlo,monospace;letter-spacing:.3em;font-variant-numeric:tabular-nums;padding:15px}
button,.btn{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;width:100%;height:56px;margin-top:6px;padding:0 20px;
border:0;border-radius:18px;font:inherit;font-size:17px;font-weight:650;letter-spacing:.02em;color:#fff;text-decoration:none;cursor:pointer;
background:linear-gradient(120deg,#2f7cf6,#5a63f6 60%,#7c5cf5);box-shadow:0 16px 32px -14px rgba(60,100,255,.85),inset 0 1px 0 rgba(255,255,255,.25);
transition:transform .2s var(--spring);animation:sl-rise .6s var(--ease) .34s both}
button::after,.btn::after{content:"";position:absolute;inset:0 auto 0 -60%;width:45%;transform:skewX(-20deg);
background:linear-gradient(90deg,transparent,rgba(255,255,255,.35),transparent);animation:sl-shine 4.5s ease-in-out 1.6s infinite}
@keyframes sl-shine{0%{left:-60%}28%,100%{left:130%}}
button:active,.btn:active{transform:scale(.97)}
.skip{margin:20px 0 0}.skip a{font-weight:600;color:var(--blue);text-decoration:none}
.alt{display:block;margin-top:18px;padding:8px;text-align:center;font-size:15px;font-weight:600;color:var(--blue);text-decoration:none}
@media(prefers-color-scheme:dark){.alt,.skip a{color:#8fb4ff}}
.err{color:var(--critical);font-weight:600}
.num{width:fit-content;margin:10px auto 14px;font:800 76px/1.1 ui-monospace,"SF Mono",Menlo,monospace;letter-spacing:.06em;font-variant-numeric:tabular-nums;
background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent;animation:sl-pop .7s var(--spring) .1s both,sl-pulse 2.4s ease-in-out 1s infinite}
@keyframes sl-pulse{50%{opacity:.7}}
.done svg{width:104px;height:104px;margin:0 auto 6px;display:block}
.done .ring{fill:url(#sl-grad);transform-origin:50% 50%;animation:sl-ring .5s var(--spring) both}
.done .tick{fill:none;stroke:#fff;stroke-width:7;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:60;stroke-dashoffset:60;animation:sl-draw .35s .35s var(--ease) forwards}
@keyframes sl-ring{from{transform:scale(0)}}@keyframes sl-draw{to{stroke-dashoffset:0}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}.done .tick{stroke-dashoffset:0}}"""

AURORA = '<div class="aurora" aria-hidden="true"><i></i><i></i><i></i></div>'

# A computer with a phone in front of it (the same picture as the launcher's "connect to your computer").
HERO = ('<div class="hero" aria-hidden="true"><span><svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="14" height="10" rx="1.8"/>'
        '<path d="M1.5 17.5h11"/><rect x="15" y="9" width="7" height="11" rx="1.6" fill="#5f73f8"/><path d="M17.7 17.5h1.6"/></svg></span></div>')

# The success ring and tick of the "registered" page, filled with the brand gradient.
DONE = ('<div class="done" aria-hidden="true"><svg viewBox="0 0 96 96"><defs><linearGradient id="sl-grad" x1="0" y1="0" x2="1" y2="1">'
        '<stop offset="0" stop-color="#17c3b2"/><stop offset=".5" stop-color="#2f7cf6"/><stop offset="1" stop-color="#7c5cf5"/></linearGradient></defs>'
        '<circle class="ring" cx="48" cy="48" r="44"/><path class="tick" d="M28 50l13 13 27-28"/></svg></div>')


def head(lang: str, title: str, extra: str = "") -> str:
    """The start of a page up to the opening of <main>. title must already be escaped."""
    return (f'<!doctype html><html lang="{lang}"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
            f'<meta name="color-scheme" content="light dark">{extra}<title>{title}</title><style>{CSS}</style></head>'
            f'<body>{AURORA}<main>')
