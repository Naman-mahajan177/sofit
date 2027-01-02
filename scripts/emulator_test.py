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

def box(n):
    return list(map(int, re.findall(r'-?\d+', n.get('bounds'))))

def matching(text):
    both = [n for n in nodes() if re.search(text, n.get('text') or '', re.I) or re.search(text, n.get('content-desc') or '', re.I)]
    # A button beats a sentence that happens to hold the same words.
    return sorted(both, key=lambda n: 'Button' not in (n.get('class') or ''))

def reach(text):
    """Looks down the page from where it is, then once more from the top, until the text sits clear of the top edge and of
    the menu at the bottom and has stopped moving. Android lists what is off screen too, and where it says that is can't be
    trusted, so the direction is never guessed from it."""
    seen = None
    for top_first in (False, True):
        if top_first:
            for _ in range(30):
                before = places(); pull('900', '1700')
                if places() == before:
                    break
        for _ in range(40):
            for n in matching(text):
                x1, y1, x2, y2 = seen = box(n)
                if y2 - y1 >= 20 and y1 >= 220 and y2 <= 2060:
                    time.sleep(0.5)
                    if any(box(m) == seen for m in matching(text)):
                        return n
            before = places(); pull('1500', '900')
            if places() == before:
                break
    shot('9-not-reached'); print('LAST SEEN AT:', seen, 'ON SCREEN:', [n.get('text') for n in nodes() if n.get('text')])
    raise SystemExit(f'FAIL: could not scroll to "{text}"')

def places():
    return [n.get('bounds') for n in nodes()]

def pull(a, b):
    adb('shell', 'input', 'swipe', '500', a, '500', b, '700'); time.sleep(1.2)

def scroll_to(text):
    return reach(text)

def press(text, then):
    """Taps something and waits for what it should bring up. A tap can land while the page is still settling."""
    for _ in range(3):
        # The menu at the bottom never scrolls, so it is tapped where it is.
        dock = docked(text) if text in DOCK else []
        tap(dock[0] if dock else reach(text))
        for _ in range(8):
            if matching(then):
                return matching(then)[0]
            time.sleep(1)
    shot('9-tap-failed'); print('ON SCREEN:', [n.get('text') for n in nodes() if n.get('text')])
    raise SystemExit(f'FAIL: tapping "{text}" did not bring up "{then}"')

def docked(text):
    return [n for n in matching(text) if box(n)[1] > 2060 and box(n)[3] > box(n)[1]]

DOCK = ('^Day$', '^Trends$', '^Coach$', '^Settings$')

def launch():
    adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1')

def alive(label):
    crash = adb('logcat', '-d', '-b', 'crash')
    errors = [l for l in adb('logcat', '-d').splitlines() if 'ReactNativeJS' in l and ' E ' in l]
    if not adb('shell', 'pidof', PKG, check=False).strip() or PKG in crash or errors:
        print(crash[:6000], *errors[:20], sep='\n')
        raise SystemExit(f'FAIL: {label}')
    print('PASS:', label)

def back():
    adb('shell', 'input', 'keyevent', 'KEYCODE_BACK')

def clear_logs():
    adb('logcat', '-c'); adb('logcat', '-b', 'crash', '-c')

mode = sys.argv[1]
# The moving sky is drawn in software on the test machine, which starves everything else. This asks for less motion.
adb('shell', 'settings', 'put', 'global', 'animator_duration_scale', '0')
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
    # Notifications are still blocked here, as on a phone where the permission was refused.
    launch(); find('How recovered do you feel'); shot('2-day-blocked'); alive('the day with data')
    tap(find('^4 of 5, good$')); time.sleep(3); shot('3-after-rating')
    if any('How recovered do you feel' in (n.get('text') or '') for n in nodes()):
        raise SystemExit('FAIL: recovery still hidden after rating')
    print('PASS: rating reveals recovery')
    scroll_to('Android is blocking notifications'); shot('3-blocked'); print('PASS: says so when notifications are blocked')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); time.sleep(2)
    adb('shell', 'pm', 'grant', PKG, 'android.permission.POST_NOTIFICATIONS')
    launch(); time.sleep(8)
    if any('is blocking notifications' in (n.get('text') or '') for n in nodes()):
        raise SystemExit('FAIL: still says blocked after notifications were allowed')
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); time.sleep(3)
    adb('shell', 'am', 'kill', PKG); time.sleep(3)
    print('process after kill:', adb('shell', 'pidof', PKG, check=False).strip() or 'gone')
    adb('shell', 'cmd', 'statusbar', 'expand-notifications'); time.sleep(3); shot('4-message')
    print('MESSAGE (held back while blocked, sent once allowed):', find('Upper Body: .* strain').get('text'))
    try:
        hard = find('^hard$', tries=2)
    except SystemExit:
        tap(find('expand')); time.sleep(2); hard = find('^hard$')
    tap(hard); time.sleep(20); shot('5-strain')
    print('SAVED:', scroll_to('Effort 9 of 10').get('text')); shot('5-effort')
    scroll_to('How hard was it'); shot('5-hiit'); alive('effort button after the app was closed')
    print('PASS: a HIIT session can be rated too')

    # The HIIT message was scheduled for later and has to survive the app being closed.
    adb('shell', 'input', 'keyevent', 'KEYCODE_HOME'); time.sleep(2); adb('shell', 'am', 'kill', PKG)
    adb('shell', 'cmd', 'statusbar', 'expand-notifications')
    print('SCHEDULED MESSAGE:', find('HIIT: .* strain', tries=120).get('text')); shot('4-scheduled')
    adb('shell', 'cmd', 'statusbar', 'collapse')

    adb('shell', 'am', 'force-stop', PKG); launch(); time.sleep(15)
    count = adb('shell', 'dumpsys', 'notification', '--noredact').count('Upper Body: ')
    print('message copies after restart:', count)
    if count:
        raise SystemExit('FAIL: the same workout was announced twice')
    print('PASS: each workout is announced once')
    if any('How recovered do you feel' in (n.get('text') or '') for n in nodes()):
        raise SystemExit('FAIL: the rating was forgotten')
    print('PASS: what was changed on the page is still there after a restart')

    press('plan and alarms', '^Add an alarm$'); press('^Add an alarm$', '^Save alarm$'); shot('6-a-alarm-edit')
    press('^Save alarm$', 'Change the .* alarm'); shot('6-a-tonight')
    alarms = adb('shell', 'dumpsys', 'alarm').count(PKG)
    print('alarm entries held by Android:', alarms)
    if not alarms:
        raise SystemExit('FAIL: the alarm was not handed to Android')
    back(); time.sleep(1)
    if matching('^Add an alarm$'):
        raise SystemExit('FAIL: back does not close a panel')
    press('^Trends$', 'Use the arrow keys to read each day'); shot('6-b-trends')
    back(); find('^Sleep$'); alive('trends, alarms and the back button')

    press('^Coach$', 'Why is my recovery'); print('REFUSED KEY:', press('Why is my recovery', 'accept your key').get('text')); shot('6-c-coach-key')
    adb('shell', 'svc', 'wifi', 'disable'); adb('shell', 'svc', 'data', 'disable'); time.sleep(4)
    print('OFFLINE:', press('Ask again', 'reach OpenRouter').get('text')); shot('6-c-coach-offline')
    adb('shell', 'svc', 'wifi', 'enable'); adb('shell', 'svc', 'data', 'enable')
    field = [n for n in nodes() if n.get('class') == 'android.widget.EditText'][-1]
    tap(field); time.sleep(3); adb('shell', 'input', 'text', 'hello'); time.sleep(1); shot('6-c-keyboard')
    low = max(int(re.findall(r'\d+', n.get('bounds'))[3]) for n in nodes() if n.get('class') == 'android.widget.EditText')
    shown = 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method')
    print('keyboard shown:', shown, 'question box ends at', low)
    if shown and low > 1700:
        raise SystemExit('FAIL: the keyboard covers the question box')
    print('PASS: the question box stays above the keyboard')
    # The menu is hidden while the keyboard is up, and the first press of back only puts the keyboard away.
    for _ in range(4):
        if docked('^Settings$'):
            break
        back(); time.sleep(2)
    else:
        shot('9-no-menu'); raise SystemExit('FAIL: the menu did not come back after the keyboard was closed')
    print('PASS: the menu comes back once the keyboard is closed')

    press('^Settings$', '^Notifications$'); shot('6-d-settings')
    press('Send a test message', 'Check your notifications'); shot('6-d-messages')
    for _ in range(10):
        if 'workout messages work' in adb('shell', 'dumpsys', 'notification', '--noredact'):
            break
        time.sleep(2)
    else:
        raise SystemExit('FAIL: test message not delivered')
    print('PASS: test message delivered')
    press('^Mistral$', 'confirm a phone number'); shot('6-d-ai')
    back(); time.sleep(2)
    adb('shell', 'cmd', 'uimode', 'night', 'yes'); adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3'); time.sleep(6)
    launch(); find('Cirrus'); time.sleep(3); shot('6-e-large-text'); alive('every screen')
