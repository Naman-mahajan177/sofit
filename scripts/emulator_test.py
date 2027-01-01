"""Installs the built apps on an emulator and checks they start, upgrade and deliver a workout message."""
import re, subprocess, sys, time
import xml.etree.ElementTree as ET

PKG = 'com.sofit.app'

def adb(*a, check=True):
    r = subprocess.run(['adb', *a], capture_output=True, text=True, timeout=120)
    if check and r.returncode:
        raise SystemExit(f'adb {a} failed: {r.stdout}{r.stderr}')
    return r.stdout

def shot(name):
    open(f'{name}.png', 'wb').write(subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout)

def nodes():
    for _ in range(5):
        adb('shell', 'uiautomator', 'dump', '/sdcard/u.xml', check=False)
        try:
            return list(ET.fromstring(adb('exec-out', 'cat', '/sdcard/u.xml')).iter('node'))
        except ET.ParseError:
            time.sleep(2)
    return []

def find(text, tries=12):
    for _ in range(tries):
        for n in nodes():
            if re.search(text, n.get('text') or '', re.I) or re.search(text, n.get('content-desc') or '', re.I):
                return n
        time.sleep(2)
    print('ON SCREEN:', [n.get('text') for n in nodes() if n.get('text')])
    raise SystemExit(f'FAIL: "{text}" not on screen')

def tap(n):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', n.get('bounds')))
    adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))

def launch():
    adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')

def alive(label):
    crash = adb('logcat', '-d', '-b', 'crash')
    errors = [l for l in adb('logcat', '-d').splitlines() if 'ReactNativeJS' in l and ' E ' in l]
    if not adb('shell', 'pidof', PKG, check=False).strip() or PKG in crash or errors:
        print(crash[:6000], *errors[:20], sep='\n')
        raise SystemExit(f'FAIL: {label}')
    print('PASS:', label)

def clear_logs():
    adb('logcat', '-c'); adb('logcat', '-b', 'crash', '-c')

mode = sys.argv[1]
if mode == 'release':
    old, new = sys.argv[2:4]
    clear_logs(); adb('install', old); launch(); time.sleep(20); alive('old version starts')
    adb('shell', 'am', 'force-stop', PKG)
    clear_logs(); adb('install', '-r', new); launch(); time.sleep(25); shot('1-after-upgrade'); alive('new version starts over the old one')
    find('Cirrus'); print('PASS: shows the new name')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); time.sleep(3)
    adb('shell', 'input', 'swipe', '500', '2000', '500', '600', '300'); time.sleep(4); shot('1-launcher')
    adb('uninstall', PKG); clear_logs(); adb('install', new); launch(); time.sleep(25); alive('fresh install starts')
else:
    clear_logs(); adb('install', sys.argv[2])
    adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS')
    launch(); find('How recovered do you feel'); shot('2-overview'); alive('overview with data')
    tap(find(r'^4$')); time.sleep(3); shot('3-after-rating')
    if any('Rate how you feel' in (n.get('text') or '') for n in nodes()):
        raise SystemExit('FAIL: recovery still hidden after rating')
    print('PASS: rating reveals recovery')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); time.sleep(3)
    adb('shell', 'am', 'kill', PKG); time.sleep(3)
    print('process after kill:', adb('shell', 'pidof', PKG, check=False).strip() or 'gone')
    adb('shell', 'cmd', 'statusbar', 'expand-notifications'); time.sleep(3); shot('4-message')
    print('MESSAGE:', find('Upper Body: .* strain').get('text'))
    try:
        hard = find('^hard$', tries=2)
    except SystemExit:
        tap(find('expand')); time.sleep(2); hard = find('^hard$')
    tap(hard); time.sleep(20); shot('5-strain')
    find('Day strain'); adb('shell', 'input', 'swipe', '500', '1900', '500', '300', '300'); time.sleep(1)
    adb('shell', 'input', 'swipe', '500', '1900', '500', '900', '300'); time.sleep(2); shot('6-effort')
    print('SAVED:', find('Effort 9/10').get('text')); alive('effort button after the app was closed')
    adb('shell', 'am', 'force-stop', PKG); launch(); time.sleep(15)
    count = adb('shell', 'dumpsys', 'notification', '--noredact').count('Upper Body: ')
    print('message copies after restart:', count)
    if count:
        raise SystemExit('FAIL: the same workout was announced twice')
    print('PASS: each workout is announced once')
