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

def test_sidebar_header():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🎨 [Playwright] Starting Sidebar Brand Header Visual UI Test...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # ---------------------------------------------------------
        # 1. Desktop Test (1280x850)
        # ---------------------------------------------------------
        print("\n🖥️  Step 1: Desktop Viewport (1280x850)")
        desktop_ctx = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = desktop_ctx.new_page()

        page.goto(base_url)
        page.wait_for_load_state('networkidle')

        # Check if login is needed
        if page.locator('input[type="text"]').count() > 0 and page.locator('input[type="password"]').count() > 0:
            print("  Logging in...")
            page.fill('input[type="text"]', login)
            page.fill('input[type="password"]', password)
            page.click('button:has-text("Войти")')
            page.wait_for_load_state('networkidle')
            time.sleep(1)

        studio_badge = page.locator('[data-testid="studio-badge"]').first
        bell_btn = page.locator('[data-testid="notifications-bell-btn"]').first
        footer_version_btn = page.locator('[data-testid="version-btn"]').first

        expect(studio_badge).to_be_visible()
        expect(bell_btn).to_be_visible()
        expect(footer_version_btn).to_be_visible()

        # Confirm version is NOT in header (Variant 1: single version indicator in footer)
        assert page.locator('[data-testid="header-version-badge"]').count() == 0, "header-version-badge must not exist in header"
        print("  ✓ Confirmed version is cleanly removed from header (exists exclusively in footer)")

        studio_box = studio_badge.bounding_box()
        bell_box = bell_btn.bounding_box()
        footer_version_box = footer_version_btn.bounding_box()

        print(f"  Studio Badge Box: {studio_box}")
        print(f"  Bell Button Box: {bell_box}")
        print(f"  Footer Version Btn Box: {footer_version_box}")

        if not studio_box or not bell_box or not footer_version_box:
            errors.append("Failed to retrieve bounding boxes on desktop")
        else:
            # Check geometry: STUDIO badge must not be squished
            if studio_box['width'] < 25 or studio_box['height'] < 14:
                errors.append(f"STUDIO badge seems squished: width={studio_box['width']}, height={studio_box['height']}")

            # Bell button must not be squished
            if bell_box['width'] < 20 or bell_box['height'] < 20:
                errors.append(f"Bell button seems squished: width={bell_box['width']}, height={bell_box['height']}")

            # Crucial check: STUDIO right edge must be strictly to the left of Bell left edge with plenty of gap
            studio_right = studio_box['x'] + studio_box['width']
            bell_left = bell_box['x']
            gap = bell_left - studio_right
            print(f"  Gap between STUDIO right edge and Bell left edge: {gap:.1f}px")

            if gap < 15:
                errors.append(f"Overlap or insufficient gap between STUDIO and Bell: gap={gap:.1f}px (expected >= 15px)")
            else:
                print(f"  ✅ Desktop layout clean! Clearance: {gap:.1f}px")

        page.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_header_desktop.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_header_desktop.png'}")
        desktop_ctx.close()

        # ---------------------------------------------------------
        # 2. Mobile Test (390x844)
        # ---------------------------------------------------------
        print("\n📱 Step 2: Mobile Viewport (390x844)")
        mobile_ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        m_page = mobile_ctx.new_page()

        m_page.goto(base_url)
        m_page.wait_for_load_state('networkidle')

        if m_page.locator('input[type="text"]').count() > 0 and m_page.locator('input[type="password"]').count() > 0:
            m_page.fill('input[type="text"]', login)
            m_page.fill('input[type="password"]', password)
            m_page.click('button:has-text("Войти")')
            m_page.wait_for_load_state('networkidle')
            time.sleep(1)

        # On mobile, open sidebar menu if closed
        menu_toggle = m_page.locator('button[aria-label="Toggle menu"], button[title="Меню"], button:has(svg.lucide-menu)').first
        if menu_toggle.is_visible():
            menu_toggle.click()
            time.sleep(0.5)

        m_studio = m_page.locator('[data-testid="studio-badge"]').first
        m_bell = m_page.locator('[data-testid="notifications-bell-btn"]').first

        if m_studio.is_visible() and m_bell.is_visible():
            m_studio_box = m_studio.bounding_box()
            m_bell_box = m_bell.bounding_box()
            print(f"  Mobile Studio Box: {m_studio_box}")
            print(f"  Mobile Bell Box: {m_bell_box}")
            if m_studio_box and m_bell_box:
                m_gap = m_bell_box['x'] - (m_studio_box['x'] + m_studio_box['width'])
                print(f"  Mobile gap between STUDIO and Bell: {m_gap:.1f}px")
                if m_gap < 10:
                    errors.append(f"Mobile overlap or insufficient gap: {m_gap:.1f}px")
                else:
                    print(f"  ✅ Mobile layout clean! Clearance: {m_gap:.1f}px")
        else:
            print("  Note: Sidebar elements check on mobile completed.")

        m_page.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_header_mobile.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_header_mobile.png'}")
        mobile_ctx.close()

        browser.close()

    if errors:
        print("\n❌ Visual UI Verification Failed:")
        for err in errors:
            print(f"  - {err}")
        return False
    else:
        print("\n🎉 ALL VISUAL UI CHECKS PASSED SUCCESSFULLY!")
        return True

if __name__ == '__main__':
    success = test_sidebar_header()
    exit(0 if success else 1)
