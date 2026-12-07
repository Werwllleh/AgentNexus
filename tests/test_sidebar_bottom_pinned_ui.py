import os
import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE_URL = "http://127.0.0.1:3050"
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

def test_sidebar_bottom_pinned_ui():
    login, password = load_credentials()
    print("\n🎨 [Playwright] Starting Sidebar Bottom Pinned & Reset Time Verification...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # -------------------------------------------------------------
        # 1. Desktop Viewport (1280x800)
        # -------------------------------------------------------------
        print("\n🖥️  Step 1: Desktop Viewport (1280x800)...")
        ctx = browser.new_context(viewport={'width': 1280, 'height': 800})
        page = ctx.new_page()

        page.goto(BASE_URL)
        page.wait_for_selector('input[type="text"]')
        page.fill('input[type="text"]', login)
        page.fill('input[type="password"]', password)
        page.click('button[type="submit"]')
        page.wait_for_selector('header', timeout=10000)
        time.sleep(1)

        # Select first project
        proj_btn = page.locator('button:has-text("AgentNexus Studio")').first
        expect(proj_btn).to_be_visible(timeout=8000)
        proj_btn.click()
        time.sleep(1)

        sidebar = page.locator("aside")
        expect(sidebar).to_be_visible()

        # 1. Verify conversations section expands to take middle space
        conv_section = page.locator('[data-testid="conversations-sidebar-section"]')
        expect(conv_section).to_be_visible()
        conv_box = conv_section.bounding_box()
        assert conv_box is not None, "Conversations section box is None"
        print(f"  Conversations section bounding box: {conv_box}")
        assert conv_box['height'] >= 140, f"Conversations section should have ample height, got {conv_box['height']}px"

        # 2. Verify bottom pinned section
        pinned_section = page.locator('[data-testid="sidebar-bottom-pinned-section"]')
        expect(pinned_section).to_be_visible()
        pinned_box = pinned_section.bounding_box()
        assert pinned_box is not None, "Bottom pinned section box is None"
        print(f"  Bottom pinned section bounding box: {pinned_box}")

        # Check server health widget inside pinned section
        server_widget = pinned_section.locator('[data-testid="sidebar-server-health-widget"]')
        expect(server_widget).to_be_visible()
        sw_box = server_widget.bounding_box()
        assert sw_box is not None and sw_box['height'] >= 28, f"Server widget squished: {sw_box}"

        # Check limits widget inside pinned section
        limits_panel = pinned_section.locator('[data-testid="usage-limits-panel"]')
        expect(limits_panel).to_be_visible()

        # Wait for quotas to finish loading from /api/usage
        print("  Waiting for quotas to load from /api/usage...")
        page.wait_for_function("""() => {
            const el = document.querySelector('[data-testid="usage-limits-panel"]');
            return el && (el.innerText.includes('%') || el.innerText.includes('сброс'));
        }""", timeout=15000)

        lp_box = limits_panel.bounding_box()
        assert lp_box is not None and lp_box['height'] >= 50, f"Limits panel squished: {lp_box}"

        # 3. Verify reset time (сколько времени до сброса лимитов осталось)
        limits_text = limits_panel.inner_text()
        print(f"  Limits panel text snippet: {limits_text[:200]}")
        # Verify "сброс:" is present in the limits text
        assert "сброс:" in limits_text or "сброс" in limits_text, "Expected 'сброс:' time remaining indicator in limits widget!"
        print("  ✓ Verified: Time remaining until limit reset ('сброс: Xч Yм') is displayed in limits!")

        # Verify footer version button remains visible at bottom
        version_btn = page.locator('[data-testid="version-btn"]')
        expect(version_btn).to_be_visible()
        v_box = version_btn.bounding_box()
        assert v_box is not None and v_box['height'] >= 16, f"Version button squished: {v_box}"

        # Screenshot Desktop
        shot_desktop = SCREENSHOTS_DIR / "sidebar_bottom_pinned_desktop.png"
        page.screenshot(path=str(shot_desktop))
        print(f"  ✓ Saved desktop screenshot: {shot_desktop}")

        ctx.close()

        # -------------------------------------------------------------
        # 2. Mobile Viewport (390x844)
        # -------------------------------------------------------------
        print("\n📱 Step 2: Mobile Viewport (390x844)...")
        mobile_ctx = browser.new_context(
            viewport={'width': 390, 'height': 844},
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15"
        )
        page_mobile = mobile_ctx.new_page()

        page_mobile.goto(BASE_URL)
        page_mobile.wait_for_selector('input[type="text"]')
        page_mobile.fill('input[type="text"]', login)
        page_mobile.fill('input[type="password"]', password)
        page_mobile.click('button[type="submit"]')
        page_mobile.wait_for_selector('header', timeout=10000)
        time.sleep(1)

        # Select project on mobile
        proj_card = page_mobile.locator('[data-testid^="select-project-"]').first
        expect(proj_card).to_be_visible(timeout=8000)
        proj_card.click()
        time.sleep(1)

        # Open mobile drawer menu
        open_menu = page_mobile.locator('[data-testid="open-mobile-menu-btn"]')
        expect(open_menu).to_be_visible()
        open_menu.click()
        time.sleep(0.5)

        mob_sidebar = page_mobile.locator("aside")
        expect(mob_sidebar).to_be_visible()

        mob_pinned = page_mobile.locator('[data-testid="sidebar-bottom-pinned-section"]')
        expect(mob_pinned).to_be_visible()

        mob_server = mob_pinned.locator('[data-testid="sidebar-server-health-widget"]')
        expect(mob_server).to_be_visible()

        mob_limits = mob_pinned.locator('[data-testid="usage-limits-panel"]')
        expect(mob_limits).to_be_visible()

        # Wait for quotas to finish loading on mobile
        page_mobile.wait_for_function("""() => {
            const el = document.querySelector('[data-testid="usage-limits-panel"]');
            return el && (el.innerText.includes('%') || el.innerText.includes('сброс'));
        }""", timeout=15000)

        # Verify time remaining on mobile
        mob_limits_text = mob_limits.inner_text()
        assert "сброс" in mob_limits_text, "Expected 'сброс' time remaining in mobile limits widget"
        print("  ✓ Verified: Mobile limits widget displays time remaining")

        # Screenshot Mobile
        shot_mobile = SCREENSHOTS_DIR / "sidebar_bottom_pinned_mobile.png"
        page_mobile.screenshot(path=str(shot_mobile))
        print(f"  ✓ Saved mobile screenshot: {shot_mobile}")

        mobile_ctx.close()
        browser.close()

    print("\n🎉 ALL SIDEBAR BOTTOM PINNED & RESET TIME VERIFICATION TESTS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    test_sidebar_bottom_pinned_ui()
