from pathlib import Path
import shutil

source = Path('chuka-city-server/public')
target = Path('public/chuka-city')
target.mkdir(parents=True, exist_ok=True)
html = (source / 'index.html').read_text(encoding='utf-8')

def remove_between(text, start, end):
    return text[:text.index(start)] + text[text.index(end, text.index(start)):]

html = remove_between(html, '<div id="date"', '<div id="start"')
html = remove_between(html, '// ---------- dating zone ----------', '// ---------- lake and boats ----------')
html = remove_between(html, '// ---------- multiplayer ----------', 'let last=0;')
html = remove_between(html, 'let ask=null;', 'function line(')
html = remove_between(html, ' if(ask){', ' if(!a){')
html = html.replace('<script src="/three.min.js">', '<script src="./three.min.js">')
html = html.replace('<button id="all">Chat all (T)</button><div class="hud" id="online"></div><div class="hud" id="feed"></div>', '')
html = remove_between(html, '<form id="talkall"', '<div id="chat"')
html = html.replace(' drawRemotes();', '')
html = html.replace('drawGuests();R.render', 'R.render')
html = html.replace(";for(const r of remotes.values())if(!r.inside)md(r,'#ff6ad5',8)", '')
html = '\n'.join(line for line in html.splitlines() if "mg.fillText('♥',DZ." not in line and 'for(const [id,r] of remotes)' not in line and "return['Dating',openDate]" not in line)
html = html.replace("$('switch').textContent", "$('switch').textContent")
html = html.replace('id="switch">Characters', 'id="switch">Pause / save')
html = html.replace('Choose who you play. Each character keeps their own money and place in town.', 'Play as one character. Collect packages and complete delivery missions around Chuka City. Progress saves on this device.')
html = html.replace('let saves=CHARS.map', 'CHARS.splice(1);\nlet saves=CHARS.map')
html = html.replace("'cc001_chars'", "'cc001_solo'")
html = html.replace('else{cash+=job.pay;say', 'else{saves[slot].missions=(saves[slot].missions||0)+1;cash+=job.pay;say')
html = html.replace("$('job').textContent=!playing?'':job.drop?", "$('job').textContent=!playing?'':`Mission ${(saves[slot].missions||0)+1} · `+(job.drop?")
html = html.replace("`Collect the package${best?' · best KSh '+best:''}`;", "`Collect the package${best?' · best KSh '+best:''}`);")
html = html.replace(' moveRemotes(dt);inside?', ' inside?')
html = html.replace('function horn(){myHorn++;', 'function horn(){')
html = html.replace('reset();requestAnimationFrame(loop);', 'const remotes=new Map();function getOut(){P.ride=null} \nreset();requestAnimationFrame(loop);')
(target / 'index.html').write_text(html, encoding='utf-8')
shutil.copyfile(source / 'three.min.js', target / 'three.min.js')
