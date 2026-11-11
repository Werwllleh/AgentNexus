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

def test_notifications():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🔔 [Playwright] Starting Web Notifications E2E Test Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        # In headless Linux, mock Notification API so it reflects granted permission
        page.add_init_script("""
            if (typeof Notification !== 'undefined') {
                Object.defineProperty(Notification, 'permission', {
                    get: () => 'granted',
                    configurable: true
                });
                Notification.requestPermission = async () => 'granted';
            }
        """)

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

        # 2. Check Bell Button in Sidebar
        print("  2. Verifying Notifications Bell button in Sidebar...")
        bell_btn = page.locator('[data-testid="notifications-bell-btn"]')
        expect(bell_btn).to_be_visible()
        box = bell_btn.bounding_box()
        assert box is not None and box['width'] >= 20 and box['height'] >= 20, f"Invalid bell button geometry: {box}"
        print(f"     ✓ Bell button visible ({box['width']}x{box['height']}px)")

        # 3. Open Notifications Modal
        print("  3. Opening Notification Settings Modal...")
        bell_btn.click()
        page.wait_for_selector('[data-testid="notification-settings-modal"]', timeout=8000)
        modal = page.locator('[data-testid="notification-settings-modal"]')
        expect(modal).to_be_visible()

        # Check permission status text (permission was granted)
        expect(modal.locator('text=Разрешение предоставлено')).to_be_visible()
        print("     ✓ Permission banner shows 'Разрешение предоставлено'")

        # 4. Check & Toggle Settings
        print("  4. Checking toggles and test audio chime...")
        toggle_sound = page.locator('[data-testid="toggle-sound"]')
        expect(toggle_sound).to_be_visible()
        
        # Test chime button
        chime_btn = page.locator('[data-testid="play-chime-btn"]')
        expect(chime_btn).to_be_visible()
        chime_btn.click()
        print("     ✓ Audio chime triggered cleanly via Web Audio API")

        # Test notification dispatch
        test_btn = page.locator('[data-testid="send-test-notification-btn"]')
        expect(test_btn).to_be_visible()
        test_btn.click()
        expect(page.locator('text=Уведомление отправлено!')).to_be_visible()
        print("     ✓ Test notification dispatched successfully")

        # Screenshot desktop modal
        time.sleep(0.3)
        page.screenshot(path=str(SCREENSHOTS_DIR / "notifications_modal_desktop.png"))

        # 5. Mobile Layout Check (390x844)
        print("  5. Checking Mobile Layout (390x844)...")
        page.set_viewport_size({'width': 390, 'height': 844})
        time.sleep(0.5)
        expect(modal).to_be_visible()
        modal_content = modal.locator('> div')
        modal_box = modal_content.bounding_box()
        assert modal_box is not None and modal_box['width'] <= 390, f"Modal overflows mobile screen: {modal_box}"
        page.screenshot(path=str(SCREENSHOTS_DIR / "notifications_modal_mobile.png"))
        print(f"     ✓ Modal fits cleanly on Mobile: w={modal_box['width']}px")

        # Restore desktop viewport
        page.set_viewport_size({'width': 1280, 'height': 850})
        time.sleep(0.3)

        # 6. Close Modal
        print("  6. Closing modal...")
        close_btn = page.locator('[data-testid="close-notification-modal-btn"]')
        expect(close_btn).to_be_visible()
        close_btn.click()
        time.sleep(0.5)
        expect(page.locator('[data-testid="notification-settings-modal"]')).not_to_be_visible()
        print("     ✓ Modal closed cleanly")

        # Verify zero critical JS errors
        critical_errors = [e for e in errors if 'favicon' not in e and '404' not in e]
        assert len(critical_errors) == 0, f"Encountered JS errors: {critical_errors}"

        browser.close()
        print("✓ [Playwright] All Web Notifications E2E checks passed successfully!\n")

if __name__ == '__main__':
    test_notifications()
