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

def swipe(down=True):
    y = ('1800', '900') if down else ('900', '1800')
    adb('shell', 'input', 'swipe', '500', y[0], '500', y[1], '400'); time.sleep(1.5)

def scroll_to(text, down=True):
    for _ in range(10):
        for n in nodes():
            if re.search(text, n.get('text') or '', re.I):
                swipe(down) if int(re.findall(r'\d+', n.get('bounds'))[3]) > 2000 else None
                return find(text)
        swipe(down)
    return find(text, tries=1)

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
    tap(find('^4 of 5$')); time.sleep(3); shot('3-after-rating')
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

    tap(scroll_to('plan and alarms')); find('Asleep by'); tap(find('Add an alarm')); time.sleep(1); shot('6-a-alarm-edit')
    tap(find('Save alarm')); find('Weekdays'); shot('6-a-tonight')
    alarms = adb('shell', 'dumpsys', 'alarm').count(PKG)
    print('alarm entries held by Android:', alarms)
    if not alarms:
        raise SystemExit('FAIL: the alarm was not handed to Android')
    back(); time.sleep(1)
    if any('Asleep by' in (n.get('text') or '') for n in nodes()):
        raise SystemExit('FAIL: back does not close a panel')
    tap(find('^Trends$')); find('Heart rate variability'); time.sleep(1); shot('6-b-trends')
    back(); find('^Sleep$'); alive('trends, alarms and the back button')

    tap(find('^Coach$')); tap(find('Why is my recovery')); print('REFUSED KEY:', find('accept your key').get('text')); shot('6-c-coach-key')
    adb('shell', 'svc', 'wifi', 'disable'); adb('shell', 'svc', 'data', 'disable'); time.sleep(4)
    tap(find('Ask again')); print('OFFLINE:', find('reach OpenRouter').get('text')); shot('6-c-coach-offline')
    adb('shell', 'svc', 'wifi', 'enable'); adb('shell', 'svc', 'data', 'enable')
    field = [n for n in nodes() if n.get('class') == 'android.widget.EditText'][-1]
    tap(field); time.sleep(3); adb('shell', 'input', 'text', 'hello'); time.sleep(1); shot('6-c-keyboard')
    low = max(int(re.findall(r'\d+', n.get('bounds'))[3]) for n in nodes() if n.get('class') == 'android.widget.EditText')
    shown = 'mInputShown=true' in adb('shell', 'dumpsys', 'input_method')
    print('keyboard shown:', shown, 'question box ends at', low)
    if shown and low > 1700:
        raise SystemExit('FAIL: the keyboard covers the question box')
    print('PASS: the question box stays above the keyboard')
    back(); time.sleep(1); back(); time.sleep(1)

    tap(find('^Settings$')); find('^Notifications$'); time.sleep(1); shot('6-d-settings')
    tap(scroll_to('Send a test message')); find('Check your notifications'); shot('6-d-messages')
    if 'workout messages work' not in adb('shell', 'dumpsys', 'notification', '--noredact'):
        raise SystemExit('FAIL: test message not delivered')
    print('PASS: test message delivered')
    tap(scroll_to('^Mistral$')); find('Mistral'); shot('6-d-ai')
    back(); time.sleep(2)
    adb('shell', 'cmd', 'uimode', 'night', 'yes'); adb('shell', 'settings', 'put', 'system', 'font_scale', '1.3'); time.sleep(6)
    launch(); find('Cirrus'); time.sleep(3); shot('6-e-large-text'); alive('every screen')
