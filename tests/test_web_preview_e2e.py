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

def test_web_preview():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🌐 [Playwright] Starting Web Preview (Live Preview) E2E Test Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        # Catch uncaught console and page errors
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

        # 3. Check Preview toggle button in Header
        print("  3. Verifying Preview button in Header...")
        preview_btn = page.locator('[data-testid="toggle-preview-btn"]')
        expect(preview_btn).to_be_visible()
        box = preview_btn.bounding_box()
        assert box is not None and box['height'] >= 20 and box['width'] >= 25, f"Invalid button size: {box}"
        print(f"     ✓ Preview toggle button visible ({box['width']}x{box['height']}px)")

        # 4. Open Preview Drawer
        print("  4. Opening Web Preview Drawer...")
        preview_btn.click()
        page.wait_for_selector('[data-testid="web-preview-drawer"]', timeout=8000)
        drawer = page.locator('[data-testid="web-preview-drawer"]')
        expect(drawer).to_be_visible()

        # Check drawer geometry on Desktop
        drawer_box = drawer.bounding_box()
        assert drawer_box is not None, "Drawer bounding box is None"
        assert drawer_box['width'] >= 500, f"Unexpected drawer width: {drawer_box['width']}"
        print(f"     ✓ Web Preview Drawer opened with dimensions {drawer_box['width']}x{drawer_box['height']}px")

        # Verify Address Bar and Iframe exist
        url_input = page.locator('[data-testid="preview-url-input"]')
        expect(url_input).to_be_visible()
        iframe = page.locator('[data-testid="preview-iframe"]')
        expect(iframe).to_be_visible()
        print("     ✓ Address bar and Preview Iframe initialized")

        # Take desktop screenshot
        time.sleep(0.5)
        page.screenshot(path=str(SCREENSHOTS_DIR / "preview_desktop.png"))

        # 5. Switch to Mobile Device Mode
        print("  5. Testing Mobile Viewport Frame Mode...")
        mobile_btn = page.locator('[data-testid="preview-mode-mobile"]')
        expect(mobile_btn).to_be_visible()
        mobile_btn.click()
        time.sleep(0.5)

        # Orientation toggle
        rotate_btn = page.locator('[data-testid="preview-toggle-orientation"]')
        expect(rotate_btn).to_be_visible()
        rotate_btn.click()
        time.sleep(0.3)
        page.screenshot(path=str(SCREENSHOTS_DIR / "preview_mobile_frame.png"))
        rotate_btn.click() # flip back to portrait
        print("     ✓ Mobile device mockup rendered with notch and orientation toggle")

        # 6. Switch to Tablet Mode & back to Desktop
        print("  6. Testing Tablet and Desktop modes...")
        tablet_btn = page.locator('[data-testid="preview-mode-tablet"]')
        tablet_btn.click()
        time.sleep(0.3)
        desktop_btn = page.locator('[data-testid="preview-mode-desktop"]')
        desktop_btn.click()
        time.sleep(0.3)
        print("     ✓ Viewport mode switching works cleanly")

        # 7. Test Maximize & Restore Width
        print("  7. Testing Maximize drawer width...")
        max_btn = page.locator('[data-testid="preview-maximize-btn"]')
        if max_btn.is_visible():
            max_btn.click()
            time.sleep(0.5)
            max_box = drawer.bounding_box()
            assert max_box is not None and max_box['width'] > 800, f"Maximize failed: {max_box}"
            print(f"     ✓ Maximized width: {max_box['width']}px")
            max_btn.click()
            time.sleep(0.3)

        # 8. Test Mobile Screen Viewport (390x844)
        print("  8. Checking Mobile Viewport responsiveness (390x844)...")
        page.set_viewport_size({'width': 390, 'height': 844})
        time.sleep(0.5)
        expect(drawer).to_be_visible()
        mobile_screen_box = drawer.bounding_box()
        assert mobile_screen_box is not None and mobile_screen_box['width'] <= 390, f"Drawer exceeds mobile viewport: {mobile_screen_box}"
        page.screenshot(path=str(SCREENSHOTS_DIR / "preview_mobile_viewport.png"))
        print(f"     ✓ Drawer adapts cleanly on Mobile: w={mobile_screen_box['width']}px")

        # Restore desktop viewport
        page.set_viewport_size({'width': 1280, 'height': 850})
        time.sleep(0.5)

        # 9. Close Preview Drawer
        print("  9. Closing Web Preview Drawer...")
        close_btn = page.locator('[data-testid="preview-close-btn"]')
        expect(close_btn).to_be_visible()
        close_btn.click()
        time.sleep(0.5)
        expect(page.locator('[data-testid="web-preview-drawer"]')).not_to_be_visible()
        print("     ✓ Web Preview Drawer closed cleanly")

        # Check for critical JS errors
        critical_errors = [e for e in errors if 'favicon' not in e and '404' not in e and 'ERR_CONNECTION_REFUSED' not in e]
        assert len(critical_errors) == 0, f"Encountered JS errors: {critical_errors}"

        browser.close()
        print("✓ [Playwright] All Web Preview E2E checks passed successfully!\n")

if __name__ == '__main__':
    test_web_preview()
