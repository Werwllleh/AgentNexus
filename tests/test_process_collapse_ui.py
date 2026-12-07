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

def test_process_collapse_ui():
    login, password = load_credentials()
    print("\n🎨 [Playwright] Starting Process Collapse & Reasoning Block Verification...")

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

        # Select first conversation if present
        conv_items = page.locator('[data-testid="conversation-item"]').all()
        if len(conv_items) > 0:
            conv_items[0].click()
            time.sleep(1.5)

        # Verify assistant cards
        assistant_cards = page.locator('[data-testid="assistant-card"]')
        print(f"  Assistant cards found: {assistant_cards.count()}")
        assert assistant_cards.count() > 0, "No assistant cards found in session"

        # Check for process collapse block
        collapse_blocks = page.locator('[data-testid="process-collapse-block"]')
        print(f"  Process collapse blocks found: {collapse_blocks.count()}")
        assert collapse_blocks.count() > 0, "Expected at least one process collapse block in assistant messages"

        first_block = collapse_blocks.first
        expect(first_block).to_be_visible()

        # Check geometry of collapse header
        header = first_block.locator('[data-testid="process-collapse-header"]')
        expect(header).to_be_visible()
        hdr_box = header.bounding_box()
        assert hdr_box is not None, "Header bounding box is None"
        print(f"  Header bounding box: {hdr_box}")
        assert hdr_box['width'] >= 200, f"Header width too narrow: {hdr_box['width']}px"
        assert hdr_box['height'] >= 30, f"Header height squished: {hdr_box['height']}px"

        # Check initial state: MUST BE COLLAPSED BY DEFAULT
        content = first_block.locator('[data-testid="process-collapse-content"]')
        assert not content.is_visible(), "Process block MUST BE COLLAPSED by default!"
        print("  ✓ Verified: Process collapse block is initially collapsed by default")

        # Check clean result content is visible separately below
        card = page.locator('[data-testid="assistant-card"]:has([data-testid="process-collapse-block"])').first
        result_content = card.locator('[data-testid="message-result-content"]')
        if result_content.count() > 0:
            expect(result_content).to_be_visible()
            res_box = result_content.bounding_box()
            assert res_box is not None and res_box['height'] >= 10, f"Result content squished: {res_box}"
            print(f"  ✓ Verified: Clean result content is visible separately below ({res_box['height']}px)")

        # Capture Desktop Collapsed Screenshot
        shot_desktop_collapsed = SCREENSHOTS_DIR / "process_collapse_desktop_collapsed.png"
        page.screenshot(path=str(shot_desktop_collapsed))
        print(f"  ✓ Saved screenshot: {shot_desktop_collapsed}")

        # Click header to EXPAND
        print("  Expanding process collapse block...")
        header.click()
        time.sleep(0.5)

        # Verify expanded state
        expect(content).to_be_visible()
        cnt_box = content.bounding_box()
        assert cnt_box is not None and cnt_box['height'] >= 30, f"Expanded content squished: {cnt_box}"
        print(f"  ✓ Verified: Expanded content is visible ({cnt_box['height']}px)")

        # Capture Desktop Expanded Screenshot
        shot_desktop_expanded = SCREENSHOTS_DIR / "process_collapse_desktop_expanded.png"
        page.screenshot(path=str(shot_desktop_expanded))
        print(f"  ✓ Saved screenshot: {shot_desktop_expanded}")

        # Click again to COLLAPSE
        header.click()
        time.sleep(0.3)
        assert not content.is_visible(), "Process block did not collapse on second click"
        print("  ✓ Verified: Re-collapsed cleanly")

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

        # On mobile, open drawer menu to select conversation
        open_menu = page_mobile.locator('[data-testid="open-mobile-menu-btn"]')
        if open_menu.is_visible():
            open_menu.click()
            time.sleep(0.5)

        # Select conversation from drawer
        mobile_conv = page_mobile.locator('[data-testid="conversation-item"]').first
        if mobile_conv.is_visible():
            mobile_conv.click()
            time.sleep(1.5)

        # Verify collapse block on mobile
        mob_blocks = page_mobile.locator('[data-testid="process-collapse-block"]')
        assert mob_blocks.count() > 0, "Expected process collapse block on mobile"

        mob_first = mob_blocks.first
        expect(mob_first).to_be_visible()

        mob_header = mob_first.locator('[data-testid="process-collapse-header"]')
        expect(mob_header).to_be_visible()
        mob_box = mob_header.bounding_box()
        assert mob_box is not None, "Mobile header box is None"
        print(f"  Mobile header bounding box: {mob_box}")
        assert mob_box['height'] >= 30, f"Mobile header squished: {mob_box['height']}px"
        assert mob_box['width'] >= 280, f"Mobile header width too small: {mob_box['width']}px"

        mob_content = mob_first.locator('[data-testid="process-collapse-content"]')
        assert not mob_content.is_visible(), "Mobile process block MUST BE COLLAPSED by default!"
        print("  ✓ Verified: Mobile process collapse block is initially collapsed")

        # Capture Mobile Collapsed Screenshot
        shot_mobile_collapsed = SCREENSHOTS_DIR / "process_collapse_mobile_collapsed.png"
        page_mobile.screenshot(path=str(shot_mobile_collapsed))
        print(f"  ✓ Saved mobile screenshot: {shot_mobile_collapsed}")

        # Expand on mobile
        mob_header.click()
        time.sleep(0.5)
        expect(mob_content).to_be_visible()
        mob_cnt_box = mob_content.bounding_box()
        assert mob_cnt_box is not None and mob_cnt_box['height'] >= 30, f"Mobile expanded content squished: {mob_cnt_box}"
        print(f"  ✓ Verified: Mobile expanded content visible ({mob_cnt_box['height']}px)")

        # Capture Mobile Expanded Screenshot
        shot_mobile_expanded = SCREENSHOTS_DIR / "process_collapse_mobile_expanded.png"
        page_mobile.screenshot(path=str(shot_mobile_expanded))
        print(f"  ✓ Saved mobile expanded screenshot: {shot_mobile_expanded}")

        mobile_ctx.close()
        browser.close()

    print("\n🎉 ALL PROCESS COLLAPSE UI VERIFICATION TESTS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    test_process_collapse_ui()
