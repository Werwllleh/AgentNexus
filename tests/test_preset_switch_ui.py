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

def test_preset_switch_ui():
    login, password = load_credentials()
    print("\n🎨 [Playwright] Starting Preset Switch & Replacement Verification...")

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

        textarea = page.locator('textarea')
        expect(textarea).to_be_visible()

        # Step A: Click "Git status" chip
        git_chip = page.locator('button:has-text("Git status")').first
        expect(git_chip).to_be_visible()
        git_chip.click()
        time.sleep(0.3)

        val1 = textarea.input_value()
        print(f"  Preset 1 text: '{val1}'")
        assert "git status" in val1.lower(), f"Expected git status preset, got: {val1}"

        # Step B: Click "Запусти тесты" chip -> MUST REPLACE, NOT APPEND!
        test_chip = page.locator('button:has-text("Запусти тесты")').first
        expect(test_chip).to_be_visible()
        test_chip.click()
        time.sleep(0.3)

        val2 = textarea.input_value()
        print(f"  Preset 2 text: '{val2}'")
        assert "тесты" in val2.lower(), f"Expected test preset, got: {val2}"
        assert "git status" not in val2.lower(), f"BUG: Previous preset was appended instead of replaced! val: {val2}"
        print("  ✓ Verified: Clicking second preset replaced previous text cleanly (no concatenation)!")

        # Step C: Click "/plan" chip -> MUST REPLACE AGAIN
        plan_chip = page.locator('button:has-text("/plan")').first
        expect(plan_chip).to_be_visible()
        plan_chip.click()
        time.sleep(0.3)

        val3 = textarea.input_value()
        print(f"  Preset 3 text: '{val3}'")
        assert val3.strip() == "/plan", f"Expected '/plan', got: {val3}"
        assert "тесты" not in val3.lower(), f"BUG: Text appended! val: {val3}"
        print("  ✓ Verified: Switching to /plan cleanly replaced text!")

        # Measure geometry
        tx_box = textarea.bounding_box()
        assert tx_box is not None and tx_box['height'] >= 30, f"Textarea squished: {tx_box}"

        # Save desktop screenshot
        shot_desktop = SCREENSHOTS_DIR / "preset_switch_desktop.png"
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

        mob_textarea = page_mobile.locator('textarea')
        expect(mob_textarea).to_be_visible()

        # Click preset 1 on mobile
        mob_chip1 = page_mobile.locator('button:has-text("Git status")').first
        expect(mob_chip1).to_be_visible()
        mob_chip1.click()
        time.sleep(0.3)

        mob_val1 = mob_textarea.input_value()
        assert "git status" in mob_val1.lower()

        # Click preset 2 on mobile -> verify replacement
        mob_chip2 = page_mobile.locator('button:has-text("Запусти тесты")').first
        expect(mob_chip2).to_be_visible()
        mob_chip2.click()
        time.sleep(0.3)

        mob_val2 = mob_textarea.input_value()
        assert "тесты" in mob_val2.lower()
        assert "git status" not in mob_val2.lower(), f"Mobile BUG: Previous preset appended! val: {mob_val2}"
        print("  ✓ Verified on mobile: Switching presets replaces text cleanly!")

        # Save mobile screenshot
        shot_mobile = SCREENSHOTS_DIR / "preset_switch_mobile.png"
        page_mobile.screenshot(path=str(shot_mobile))
        print(f"  ✓ Saved mobile screenshot: {shot_mobile}")

        mobile_ctx.close()
        browser.close()

    print("\n🎉 ALL PRESET SWITCH VERIFICATION TESTS PASSED SUCCESSFULLY!")

if __name__ == "__main__":
    test_preset_switch_ui()
