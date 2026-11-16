import os
import time
import json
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

def test_strata_visual_ui():
    login, password = load_credentials()

    print("\n🎨 [Playwright] Starting Strata AI Visual Verification Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # -------------------------------------------------------------------
        # Test 1: Desktop Viewport (1280x850) - Overall Strata Aesthetic
        # -------------------------------------------------------------------
        print("\n🖥️  Step 1: Desktop Viewport (1280x850)...")
        ctx = browser.new_context(viewport={'width': 1280, 'height': 850})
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
        time.sleep(0.5)

        # 1.1 Verify Sidebar Strata elements
        sidebar = page.locator("aside")
        expect(sidebar).to_be_visible()
        studio_badge = page.locator('[data-testid="studio-badge"]')
        expect(studio_badge).to_be_visible()
        assert studio_badge.text_content().strip() == "STUDIO"

        # Check server metrics widget
        server_widget = page.locator('[data-testid="sidebar-server-health-widget"]')
        expect(server_widget).to_be_visible()
        sw_box = server_widget.bounding_box()
        assert sw_box is not None and sw_box['height'] >= 30, f"Server widget box squished: {sw_box}"

        # 1.2 Verify Strata Prompt Input Dock
        send_btn = page.locator('[data-testid="send-prompt-btn"]')
        expect(send_btn).to_be_visible()
        btn_box = send_btn.bounding_box()
        assert btn_box is not None and btn_box['width'] >= 28 and btn_box['height'] >= 28, f"Send button squished: {btn_box}"

        engine_btn = page.locator('[data-testid="engine-selector-btn"]')
        expect(engine_btn).to_be_visible()

        # Capture Desktop Full Screen
        shot_desktop = SCREENSHOTS_DIR / "strata_desktop_view.png"
        page.screenshot(path=str(shot_desktop))
        print(f"  ✓ Saved desktop screenshot: {shot_desktop}")

        # -------------------------------------------------------------------
        # Test 2: Message Cards & Strata Reasoning / Thinking Box
        # -------------------------------------------------------------------
        print("\n🧠 Step 2: Testing Strata Reasoning & Message UI...")
        conv_items = page.locator('[data-testid="conversation-item"]').all()
        if len(conv_items) > 0:
            conv_items[0].click()
            time.sleep(1)

        assistant_cards = page.locator('[data-testid="assistant-card"]').all()
        print(f"  Found {len(assistant_cards)} assistant cards in current session")

        if len(assistant_cards) > 0:
            first_assistant = assistant_cards[0]
            expect(first_assistant).to_be_visible()
            badge = first_assistant.locator('text=AgentNexus AI').first
            if badge.is_visible():
                print("  ✓ 'AgentNexus AI' header visible in Assistant card")
            assert not first_assistant.locator('text=Strata AI').is_visible(), "Strata AI badge must be removed!"

        # Capture Assistant view screenshot
        shot_assistant = SCREENSHOTS_DIR / "strata_messages_view.png"
        page.screenshot(path=str(shot_assistant))
        print(f"  ✓ Saved messages screenshot: {shot_assistant}")

        ctx.close()

        # -------------------------------------------------------------------
        # Test 3: Mobile Viewport (390x844) - Strata Mobile Experience
        # -------------------------------------------------------------------
        print("\n📱 Step 3: Mobile Viewport (390x844)...")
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

        # Select project on mobile from main view
        proj_card = page_mobile.locator('[data-testid^="select-project-"]').first
        expect(proj_card).to_be_visible(timeout=8000)
        proj_card.click()
        time.sleep(0.5)

        # Mobile input dock visibility
        mobile_input = page_mobile.locator('textarea')
        expect(mobile_input).to_be_visible()

        mobile_send = page_mobile.locator('[data-testid="send-prompt-btn"]')
        expect(mobile_send).to_be_visible()

        shot_mobile = SCREENSHOTS_DIR / "strata_mobile_view.png"
        page_mobile.screenshot(path=str(shot_mobile))
        print(f"  ✓ Saved mobile screenshot: {shot_mobile}")

        # Open mobile sidebar
        open_menu = page_mobile.locator('[data-testid="open-mobile-menu-btn"]')
        expect(open_menu).to_be_visible()
        open_menu.click()
        time.sleep(0.5)

        mobile_sidebar = page_mobile.locator('aside')
        expect(mobile_sidebar).to_be_visible()

        shot_mobile_sidebar = SCREENSHOTS_DIR / "strata_mobile_sidebar.png"
        page_mobile.screenshot(path=str(shot_mobile_sidebar))
        print(f"  ✓ Saved mobile sidebar screenshot: {shot_mobile_sidebar}")

        mobile_ctx.close()
        browser.close()

    print("\n🎉 ALL STRATA AI VISUAL UI TESTS PASSED!")

if __name__ == "__main__":
    test_strata_visual_ui()
