"""Synthetic multi-post profile capture fixture; uses no real X content."""
import base64,io
from PIL import Image

COLORS=[(13,180,150),(213,67,32),(82,92,219),(162,51,177)]

def timeline_html():
    blocks=[]
    for i in range(18):
        id=9100+i
        color=COLORS[i%len(COLORS)]
        rgb="rgb(%d,%d,%d)"%color
        blocks.append(f'''<div class="virtual-row" id="row-{id}" style="transform:translateY({i*281.4:.1f}px)">
        <article data-testid="tweet" id="post-{id}">
        <div data-testid="User-Name"><a href="/fixture">Fixture author</a><a href="/fixture">@fixture</a></div>
        <a href="/fixture/status/{id}"><time datetime="2026-12-20T12:00:00Z">Dec 20</time></a>
        <div data-testid="tweetText">Fixture post {id}<br>Translated from another language</div>
        <div class="stamp" style="background:{rgb}"></div>
        <div role="group" class="action-row"><button data-engagement-action="reply">Reply</button><button data-engagement-action="like">Like</button><button data-testid="bookmark">Bookmark</button><button data-testid="share">Share</button></div>
        </article></div>''')
    return '''<!doctype html><meta charset=utf-8><title>Synthetic profile timeline</title>
    <style>body{margin:0;background:#fd1234;color:#111}#profile{margin:0 20px;width:352px}header{height:180px;background:#1355aa;color:white}#feed{position:relative;height:5400px;margin-top:2px} .virtual-row{position:absolute;top:0;left:0;width:100%} article{box-sizing:border-box;height:250px;width:352px;padding:13px;border:2px solid #111;background:#fcfcfc;position:relative} .stamp{position:absolute;left:120px;top:100px;width:70px;height:55px}.action-row{position:absolute;bottom:5px;left:6px;right:6px;display:flex;align-items:center;justify-content:space-between;height:35px}button{font-size:12px}a{color:black}</style>
    <main id="profile"><header>Fixture profile</header><section id="feed" aria-label="Profile posts">'''+"".join(blocks)+'''</section></main>'''

def check_snapshot(record,id):
    assert record["website"]==f"https://x.com/fixture/status/{id}",record["website"]
    assert record["url"].startswith("data:image/png;base64,")
    im=Image.open(io.BytesIO(base64.b64decode(record["url"].split(",",1)[1]))).convert("RGB")
    color=COLORS[(id-9100)%len(COLORS)]
    assert im.getpixel((int(im.width*.40),int(im.height*.50)))==color,(im.size,color,im.getpixel((int(im.width*.40),int(im.height*.50))))
    extrema=im.getcolors(maxcolors=im.width*im.height)
    assert (253,18,52) not in {c for n,c in extrema},"outside profile background leaked"
    return im.size


def instrument_collector(collector):
    # Only the disposable synthetic browser add-on: expose exact geometry
    # and arm deterministic fixture mutations, never in distribution.
    start='    nativeSelection={token,article,status:{...status},capture,page:location.href,'
    assert collector.count(start)==1
    collector=collector.replace(start,'    document.documentElement.dataset.fixtureMeasured=JSON.stringify({capture,post:status.id,page:location.href,scrollY,time:performance.now()});\n'+start)
    anchor='    const identity=nativeIdentityIssue(selection);' if 'function nativeVerificationIssue(' in collector else '    const changed=actionText("原帖位置或状态已变化，请重新截图","Post changed; capture again");'
    assert collector.count(anchor)==1
    collector=collector.replace(anchor,'    let trace;try{trace={capture,now:nativeGeometry(selection.article),post:nativeStatus(selection.article)?.id,page:location.href,scrollY,expires:selection.expires-Date.now()}}catch(error){trace={error:String(error.message)}};document.documentElement.dataset.fixtureVerified=JSON.stringify(trace);\n'+anchor)
    anchor='    selection.capture=capture;selection.capturedAt=new Date().toISOString();'
    if anchor in collector:collector=collector.replace(anchor,anchor+'\n    document.documentElement.dataset.fixtureRemeasured=JSON.stringify({capture,at:performance.now()});',1)
    return collector
