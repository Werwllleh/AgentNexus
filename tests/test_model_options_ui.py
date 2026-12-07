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

def test_model_options():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🔍 [Playwright] Starting Model Selector & Engine Verification Test...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        # 1. Desktop Test
        print("  1. Testing Desktop Viewport (1280x850)...")
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        page.on('pageerror', lambda err: errors.append(f"PAGE ERROR: {err}"))
        page.on('console', lambda msg: errors.append(f"CONSOLE: {msg.text}") if msg.type == 'error' else None)

        page.goto(base_url)
        page.wait_for_selector('input[type="text"]')
        page.fill('input[type="text"]', login)
        page.fill('input[type="password"]', password)
        page.click('button[type="submit"]')
        page.wait_for_selector('header', timeout=10000)

        # Select project
        proj_btn = page.locator('button:has-text("AgentNexus Studio")').first
        expect(proj_btn).to_be_visible(timeout=8000)
        proj_btn.click()
        time.sleep(0.5)

        # Check engine selector button
        engine_btn = page.locator('[data-testid="engine-selector-btn"]')
        expect(engine_btn).to_be_visible()
        btn_box = engine_btn.bounding_box()
        assert btn_box is not None and btn_box['width'] >= 50 and btn_box['height'] >= 20, f"Engine button invalid: {btn_box}"
        print(f"     ✓ Engine button visible ({btn_box['width']}x{btn_box['height']}px)")

        # Open options popup
        engine_btn.click()
        time.sleep(0.3)

        popup = page.locator('[data-testid="engine-options-popup"]')
        expect(popup).to_be_visible()
        popup_box = popup.bounding_box()
        assert popup_box is not None and popup_box['width'] >= 200, f"Popup invalid: {popup_box}"
        print(f"     ✓ Options popup opened ({popup_box['width']}x{popup_box['height']}px)")

        # 1. Verify "gemini-chat" is NOT present anywhere in popup
        popup_text = popup.inner_text().lower()
        assert 'gemini-chat' not in popup_text, "Found 'gemini-chat' in popup!"
        assert 'gemini-чат' not in popup_text, "Found 'Gemini-чат' in popup!"
        assert 'hydrogen' not in popup_text, "Found 'hydrogen' model in popup!"
        assert 'neon' not in popup_text, "Found 'neon' model in popup!"
        print("     ✓ Verified absence of gemini-chat, hydrogen, and neon")

        # 2. Verify Available Engines (gemini, claude, openai)
        engines_grid = popup.locator('.grid.grid-cols-3')
        expect(engines_grid).to_be_visible()
        engine_buttons = engines_grid.locator('button').all()
        engine_names = [b.inner_text().strip().lower() for b in engine_buttons]
        print(f"     ✓ Engines found: {engine_names}")
        assert 'gemini' in engine_names, "Missing 'gemini' engine"
        assert 'claude' in engine_names, "Missing 'claude' engine"
        assert 'openai' in engine_names, "Missing 'openai' engine"
        assert 'gemini-chat' not in engine_names, "'gemini-chat' engine button exists!"

        # 3. Check Models Dropdown for Gemini
        model_select = popup.locator('select').first
        expect(model_select).to_be_visible()
        options = model_select.locator('option').all()
        option_values = [opt.get_attribute('value') for opt in options]
        option_texts = [opt.inner_text() for opt in options]
        print(f"     ✓ Gemini models: {option_values}")

        for val in option_values:
            assert 'hydrogen' not in val.lower(), f"Unexpected model {val}"
            assert 'neon' not in val.lower(), f"Unexpected model {val}"

        # Take screenshot of Desktop Popup
        page.screenshot(path=str(SCREENSHOTS_DIR / "model_options_desktop.png"))

        # 4. Switch to Claude engine and check
        claude_btn = engines_grid.locator('button:has-text("claude")')
        claude_btn.click()
        time.sleep(0.3)
        claude_options = [opt.get_attribute('value') for opt in model_select.locator('option').all()]
        print(f"     ✓ Claude models: {claude_options}")
        assert 'sonnet' in claude_options

        # 5. Switch to OpenAI engine and check
        openai_btn = engines_grid.locator('button:has-text("openai")')
        openai_btn.click()
        time.sleep(0.3)
        openai_options = [opt.get_attribute('value') for opt in model_select.locator('option').all()]
        print(f"     ✓ OpenAI models: {openai_options}")
        assert 'gpt-4o' in openai_options

        # Switch back to Gemini
        gemini_btn = engines_grid.locator('button:has-text("gemini")')
        gemini_btn.click()
        time.sleep(0.3)

        # Close popup
        engine_btn.click()
        time.sleep(0.3)
        expect(popup).not_to_be_visible()

        # 2. Mobile Viewport Test (390x844)
        print("  2. Testing Mobile Viewport (390x844)...")
        mobile_ctx = browser.new_context(
            viewport={'width': 390, 'height': 844},
            is_mobile=True,
            has_touch=True
        )
        mobile_page = mobile_ctx.new_page()
        mobile_page.goto(base_url)
        mobile_page.wait_for_selector('input[type="text"]')
        mobile_page.fill('input[type="text"]', login)
        mobile_page.fill('input[type="password"]', password)
        mobile_page.click('button[type="submit"]')
        mobile_page.wait_for_selector('header', timeout=10000)

        mobile_proj = mobile_page.locator('[data-testid^="select-project-"]').first
        expect(mobile_proj).to_be_visible(timeout=8000)
        mobile_proj.click()
        time.sleep(0.5)

        m_engine_btn = mobile_page.locator('[data-testid="engine-selector-btn"]')
        expect(m_engine_btn).to_be_visible()
        m_engine_btn.click()
        time.sleep(0.3)

        m_popup = mobile_page.locator('[data-testid="engine-options-popup"]')
        expect(m_popup).to_be_visible()
        m_box = m_popup.bounding_box()
        assert m_box is not None and m_box['width'] >= 200, f"Mobile popup invalid: {m_box}"
        assert m_box['x'] >= 0 and m_box['x'] + m_box['width'] <= 390, f"Mobile popup overflows screen: {m_box}"

        m_text = m_popup.inner_text().lower()
        assert 'gemini-chat' not in m_text
        assert 'hydrogen' not in m_text
        assert 'neon' not in m_text
        print("     ✓ Mobile popup fits viewport without horizontal overflow and has no gemini-chat/hydrogen/neon")

        mobile_page.screenshot(path=str(SCREENSHOTS_DIR / "model_options_mobile.png"))

        browser.close()

    print(f"\n🎉 All Model Options UI tests passed successfully! Screenshots in {SCREENSHOTS_DIR}\n")

if __name__ == "__main__":
    test_model_options()
