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

def test_terminal():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n📟 [Playwright] Starting Web Terminal PTY E2E Test Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        # Listen for errors
        page.on('pageerror', lambda err: errors.append(f"PAGE ERROR: {err}"))
        page.on('console', lambda msg: errors.append(f"CONSOLE: {msg.text}") if msg.type == 'error' else None)

        # 1. Login
        print("  1. Logging in...")
        page.goto(base_url)
        page.wait_for_selector('input[type="text"]')
        page.fill('input[type="text"]', login)
        page.fill('input[type="password"]', password)
        page.click('button[type="submit"]')
        page.wait_for_selector('header', timeout=10000)

        # 2. Select Project
        print("  2. Selecting AgentNexus Studio project...")
        proj_btn = page.locator('button:has-text("AgentNexus Studio")').first
        expect(proj_btn).to_be_visible(timeout=8000)
        proj_btn.click()
        time.sleep(0.5)

        # 3. Check Terminal toggle button in Header
        print("  3. Verifying Terminal button in Header...")
        term_btn = page.locator('[data-testid="toggle-terminal-btn"]')
        expect(term_btn).to_be_visible()
        box = term_btn.bounding_box()
        assert box is not None and box['height'] >= 20 and box['width'] >= 25, f"Invalid button size: {box}"
        print(f"     ✓ Terminal toggle button visible ({box['width']}x{box['height']}px)")

        # 4. Open Terminal Drawer
        print("  4. Opening Terminal Drawer...")
        term_btn.click()
        page.wait_for_selector('[data-testid="terminal-drawer"]', timeout=8000)
        drawer = page.locator('[data-testid="terminal-drawer"]')
        expect(drawer).to_be_visible()

        # Check desktop geometry (must start at sidebar offset md:left-72 = 288px)
        drawer_box = drawer.bounding_box()
        assert drawer_box is not None, "Drawer bounding box is None"
        assert drawer_box['x'] >= 280, f"Drawer occluded by sidebar: x={drawer_box['x']}"
        assert drawer_box['width'] <= 1000, f"Drawer width unexpected: {drawer_box['width']}"
        print(f"     ✓ Terminal layout offset correctly beside sidebar: x={drawer_box['x']}, w={drawer_box['width']}")

        # Check terminal screen container
        term_container = page.locator('[data-testid="terminal-container"]')
        expect(term_container).to_be_visible()

        # Wait for terminal pty prompt to initialize
        time.sleep(1.5)

        # Check active status badge
        expect(drawer.locator('text=Активен')).to_be_visible()

        # Take screenshot of open terminal
        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_desktop.png"))
        print("     ✓ Terminal Drawer opened and PTY is active")

        # 5. Test Maximize & Restore
        print("  5. Testing Maximize toggle...")
        max_btn = drawer.locator('button[title*="Развернуть"]')
        expect(max_btn).to_be_visible()
        max_btn.click()
        time.sleep(0.5)

        drawer_box = drawer.bounding_box()
        assert drawer_box is not None and drawer_box['height'] > 400, f"Maximize failed: {drawer_box}"
        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_maximized.png"))
        print(f"     ✓ Maximized height: {drawer_box['height']}px")

        # Restore height
        restore_btn = drawer.locator('button[title*="Восстановить"]')
        expect(restore_btn).to_be_visible()
        restore_btn.click()
        time.sleep(0.5)

        # 6. Mobile Viewport Check (390x844)
        print("  6. Checking Mobile layout (390x844)...")
        page.set_viewport_size({'width': 390, 'height': 844})
        time.sleep(0.5)
        expect(drawer).to_be_visible()
        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_mobile.png"))
        print("     ✓ Terminal Drawer adapts cleanly to mobile viewport")

        # Restore desktop
        page.set_viewport_size({'width': 1280, 'height': 850})
        time.sleep(0.5)

        # 7. Close Terminal
        print("  7. Closing Terminal Drawer...")
        close_btn = drawer.locator('button[title="Закрыть терминал"]')
        expect(close_btn).to_be_visible()
        close_btn.click()
        time.sleep(0.5)

        expect(page.locator('[data-testid="terminal-drawer"]')).not_to_be_visible()
        print("     ✓ Terminal Drawer closed cleanly")

        # Ensure no uncaught JS errors
        critical_errors = [e for e in errors if 'favicon' not in e and '404' not in e]
        assert len(critical_errors) == 0, f"Encountered JS errors: {critical_errors}"

        browser.close()
        print("✓ [Playwright] All Terminal PTY E2E checks passed successfully!\n")

if __name__ == '__main__':
    test_terminal()
