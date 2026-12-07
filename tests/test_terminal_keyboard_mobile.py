import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ENV_FILE = Path(__file__).resolve().parent.parent / '.env'
SCREENSHOTS_DIR = Path(__file__).resolve().parent / 'screenshots'
SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)

def load_credentials():
    login = None
    password = None
    if ENV_FILE.exists():
        with open(ENV_FILE, 'r', encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if line.startswith('#') or not line or '=' not in line:
                    continue
                k, v = line.split('=', 1)
                k = k.strip()
                v = v.strip().strip('"').strip("'")
                if k in ('APP_LOGIN', 'USER_LOGIN'):
                    login = v
                elif k in ('APP_PASSWORD', 'USER_PASSWORD'):
                    password = v
    if not login or not password:
        raise ValueError("Missing credentials in .env file")
    return login, password

def test_mobile_keyboard_terminal():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n📱 [Playwright] Starting Mobile Terminal Keyboard & Viewport Test...")

    with sync_playwright() as p:
        # Launch mobile emulation (iPhone 12/13/14 viewport: 390x844)
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(
            viewport={'width': 390, 'height': 844},
            is_mobile=True,
            has_touch=True,
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1"
        )
        page = context.new_page()

        page.on('pageerror', lambda err: errors.append(f"PAGE ERROR: {err}"))
        page.on('console', lambda msg: errors.append(f"CONSOLE: {msg.text}") if msg.type == 'error' else None)

        # 1. Login
        print("  1. Logging in on Mobile Viewport (390x844)...")
        page.goto(base_url)
        page.wait_for_selector('input[type="text"]')
        page.fill('input[type="text"]', login)
        page.fill('input[type="password"]', password)
        page.click('button[type="submit"]')
        page.wait_for_selector('header', timeout=10000)

        # 2. Select Project via Project Grid card
        print("  2. Selecting Project via mobile card...")
        # In mobile view when no project is selected, the project grid cards are in viewport
        proj_card = page.locator('[data-testid^="select-project-"]').first
        expect(proj_card).to_be_visible(timeout=8000)
        proj_card.click()
        time.sleep(0.5)

        # 3. Open Terminal Drawer
        print("  3. Opening Terminal Drawer on Mobile...")
        term_btn = page.locator('[data-testid="toggle-terminal-btn"]')
        expect(term_btn).to_be_visible(timeout=8000)
        term_btn.click()

        page.wait_for_selector('[data-testid="terminal-drawer"]', timeout=8000)
        drawer = page.locator('[data-testid="terminal-drawer"]')
        expect(drawer).to_be_visible()

        # Check mobile accessory toolbar
        mobile_keys = page.locator('[data-testid="terminal-mobile-keys"]')
        expect(mobile_keys).to_be_visible()
        keys_box = mobile_keys.bounding_box()
        assert keys_box is not None and keys_box['height'] >= 20 and keys_box['width'] >= 300, f"Mobile keys bad dimensions: {keys_box}"
        print(f"     ✓ Mobile keys accessory toolbar visible ({keys_box['width']}x{keys_box['height']}px)")

        # Verify accessory buttons (ESC, TAB, ^C, ^D, ↑, ↓, |, ~, /)
        for key_label in ['ESC', 'TAB', '^C', '^D', '↑', '↓', '|', '~', '/']:
            btn = mobile_keys.locator(f'button:has-text("{key_label}")')
            expect(btn).to_be_visible()
            bbox = btn.bounding_box()
            assert bbox is not None and bbox['width'] >= 20 and bbox['height'] >= 18, f"Button {key_label} invalid size: {bbox}"
        print("     ✓ All mobile accessory buttons verified with proper tap targets")

        # Initial drawer bounding box before keyboard opens
        box_initial = drawer.bounding_box()
        assert box_initial is not None
        assert box_initial['y'] + box_initial['height'] >= 840, f"Initial drawer not at bottom: {box_initial}"
        print(f"     ✓ Initial Drawer bottom aligned: y={box_initial['y']}, h={box_initial['height']}")

        # Screenshot before keyboard
        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_mobile_initial.png"))

        # 4. Simulate Virtual Keyboard Opening (e.g. keyboard height = 300px)
        # On mobile browsers with interactive-widget=resizes-content and visualViewport,
        # visualViewport height shrinks from 844 to 544.
        print("  4. Simulating Mobile Virtual Keyboard open (height 300px)...")
        page.evaluate("""() => {
            // Emulate visualViewport resize event
            Object.defineProperty(window.visualViewport, 'height', {
                writable: true,
                configurable: true,
                value: 544
            });
            Object.defineProperty(window.visualViewport, 'offsetTop', {
                writable: true,
                configurable: true,
                value: 0
            });
            window.visualViewport.dispatchEvent(new Event('resize'));
        }""")
        time.sleep(0.5)

        # 5. Verify Drawer position & geometry above virtual keyboard
        box_with_keyboard = drawer.bounding_box()
        assert box_with_keyboard is not None, "Drawer box is None with keyboard"
        print(f"     ✓ Drawer position with keyboard: y={box_with_keyboard['y']}, h={box_with_keyboard['height']}, bottom={box_with_keyboard['y'] + box_with_keyboard['height']}")

        # The bottom edge (y + height) must be lifted directly to ~544px (above 300px keyboard)
        # Allow +/- 5px tolerance for borders
        assert abs((box_with_keyboard['y'] + box_with_keyboard['height']) - 544) <= 5, \
            f"Drawer bottom not lifted above virtual keyboard! Bottom: {box_with_keyboard['y'] + box_with_keyboard['height']} (expected ~544)"
        
        # Drawer height must fit in available viewport (544px)
        assert box_with_keyboard['y'] >= 10, f"Drawer top cut off at top of screen: y={box_with_keyboard['y']}"
        assert box_with_keyboard['height'] >= 150, f"Drawer height too compressed: {box_with_keyboard['height']}"

        # Terminal container must remain visible with adequate height
        term_box = page.locator('[data-testid="terminal-container"]').bounding_box()
        assert term_box is not None and term_box['height'] >= 60, f"Terminal container squished: {term_box}"
        print(f"     ✓ Terminal container visible and sized properly above keyboard: {term_box['width']}x{term_box['height']}px")

        # 6. Test Mobile Keys Interactivity with Keyboard Open
        print("  6. Testing accessory keys interactivity (TAB, ^C, ↑)...")
        tab_btn = mobile_keys.locator('button:has-text("TAB")')
        tab_btn.click()
        ctrl_c_btn = mobile_keys.locator('button:has-text("^C")')
        ctrl_c_btn.click()
        up_btn = mobile_keys.locator('button:has-text("↑")')
        up_btn.click()
        time.sleep(0.5)
        print("     ✓ Mobile accessory keys clicked without errors")

        # Screenshot with virtual keyboard simulated
        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_mobile_with_keyboard.png"))

        # 7. Simulate Virtual Keyboard Closing (height restored to 844px)
        print("  7. Simulating Virtual Keyboard close (height restored to 844px)...")
        page.evaluate("""() => {
            Object.defineProperty(window.visualViewport, 'height', {
                writable: true,
                configurable: true,
                value: 844
            });
            window.visualViewport.dispatchEvent(new Event('resize'));
        }""")
        time.sleep(0.5)

        box_restored = drawer.bounding_box()
        assert box_restored is not None
        assert abs((box_restored['y'] + box_restored['height']) - 844) <= 5, \
            f"Drawer bottom not restored to bottom of window: {box_restored}"
        print(f"     ✓ Drawer bottom cleanly restored to window bottom: {box_restored['y'] + box_restored['height']}")

        # 8. Verify Desktop Viewport hiding mobile keys
        print("  8. Verifying Desktop Viewport (1280x800)...")
        desktop_page = browser.new_page(viewport={'width': 1280, 'height': 800})
        desktop_page.goto(base_url)
        desktop_page.wait_for_selector('input[type="text"]')
        desktop_page.fill('input[type="text"]', login)
        desktop_page.fill('input[type="password"]', password)
        desktop_page.click('button[type="submit"]')
        desktop_page.wait_for_selector('header', timeout=10000)

        desktop_page.locator('[data-testid^="select-project-"]').first.click()
        time.sleep(0.3)
        desktop_page.locator('[data-testid="toggle-terminal-btn"]').click()
        desktop_page.wait_for_selector('[data-testid="terminal-drawer"]')

        # On desktop, mobile keys should NOT be visible
        desktop_mobile_keys = desktop_page.locator('[data-testid="terminal-mobile-keys"]')
        expect(desktop_mobile_keys).not_to_be_visible()
        print("     ✓ Mobile accessory toolbar hidden on desktop (sm:hidden)")

        desktop_page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_desktop_verified.png"))

        browser.close()

    print(f"\n✨ All tests passed! Check screenshots in {SCREENSHOTS_DIR}")

if __name__ == "__main__":
    test_mobile_keyboard_terminal()
