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

def test_gemini_chat_mode_e2e():
    login, password = load_credentials()
    print("\n🚀 [Playwright] Starting Gemini 4 Chat Mode E2E & Visual Verification...")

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

        # Verify Mode Switcher exists in Sidebar
        mode_switcher = page.locator('[data-testid="mode-switcher-container"]')
        expect(mode_switcher).to_be_visible()
        ms_box = mode_switcher.bounding_box()
        assert ms_box is not None and ms_box['height'] > 25, "Mode switcher not properly sized"
        print(f"  ✅ Mode Switcher visible: {ms_box}")

        projects_btn = page.locator('[data-testid="mode-projects-btn"]')
        chat_btn = page.locator('[data-testid="mode-chat-btn"]')
        expect(projects_btn).to_be_visible()
        expect(chat_btn).to_be_visible()

        # Switch to "AI Чат" mode
        print("  Switching to AI Chat Mode...")
        chat_btn.click()
        time.sleep(1)

        # Verify Chat Mode sidebar header and badge
        chat_sidebar_header = page.locator('[data-testid="chat-mode-sidebar-header"]')
        expect(chat_sidebar_header).to_be_visible()
        assert "3.8 FLASH" in chat_sidebar_header.inner_text().upper()
        # Verify the requested text has been removed
        assert "Работает через локальный AI-движок" not in chat_sidebar_header.inner_text()
        print("  ✅ Chat sidebar header verified and obsolete description text confirmed removed")

        # Verify Top Header in Chat Area
        chat_model_badge = page.locator('[data-testid="chat-mode-model-badge"]')
        expect(chat_model_badge).to_be_visible()
        cmb_box = chat_model_badge.bounding_box()
        assert cmb_box is not None and cmb_box['width'] > 50, "Chat model badge bounding box invalid"
        assert "Gemini 3.8 Flash" in chat_model_badge.inner_text()
        print(f"  ✅ Chat header model badge visible: {cmb_box}")

        # Verify background session banner has been removed as requested
        expect(page.locator('text="Сессия в фоне: вкладку браузера можно закрывать в любой момент."')).not_to_be_visible()
        print("  ✅ Background session banner confirmed removed")

        # Verify Model Selector is REMOVED in Chat Mode (only static indicator visible)
        expect(page.locator('[data-testid="engine-selector-btn"]')).not_to_be_visible()
        chat_model_ind = page.locator('[data-testid="chat-model-indicator"]')
        expect(chat_model_ind).to_be_visible()
        assert "Gemini 3.8 Flash" in chat_model_ind.inner_text()
        cmi_box = chat_model_ind.bounding_box()
        assert cmi_box is not None and cmi_box['width'] > 50, "Chat model indicator bounding box invalid"
        print(f"  ✅ Model selection dropdown removed in Chat Mode, static badge active: {cmi_box}")

        # Check if welcome screen is shown or click "Новый" to test fresh welcome screen
        new_conv_btn = page.locator('[data-testid="new-conversation-btn"]')
        expect(new_conv_btn).to_be_visible()

        welcome_title = page.locator('[data-testid="chat-welcome-title"]')
        if not welcome_title.is_visible():
            print("  Opening a new fresh chat to inspect welcome screen...")
            new_conv_btn.click()
            time.sleep(1)

        expect(welcome_title).to_be_visible(timeout=5000)
        assert "Gemini 3.8 Flash" in welcome_title.inner_text()
        print(f"  ✅ Welcome screen visible: {welcome_title.inner_text()}")

        card_0 = page.locator('[data-testid="starter-prompt-card-0"]')
        card_1 = page.locator('[data-testid="starter-prompt-card-1"]')
        expect(card_0).to_be_visible()
        expect(card_1).to_be_visible()
        c0_box = card_0.bounding_box()
        c1_box = card_1.bounding_box()
        assert c0_box is not None and c0_box['height'] > 40, "Starter card 0 invalid"
        assert c1_box is not None and c1_box['height'] > 40, "Starter card 1 invalid"
        assert "3.8 Flash" in card_0.inner_text()
        assert "3.8 Flash" in card_1.inner_text()
        print(f"  ✅ Starter card 0 (Flash Quick): {c0_box}")
        print(f"  ✅ Starter card 1 (Flash Analysis): {c1_box}")

        # Verify Input Card and Quick Chips
        chips = page.locator('button:has-text("3.8 Flash: Кратко")')
        expect(chips).to_be_visible()
        analysis_chip = page.locator('button:has-text("3.8 Flash: Анализ")')
        expect(analysis_chip).to_be_visible()
        print("  ✅ 3.8 Flash quick prompt chips verified")

        # Verify Attach File Button (Paperclip) and File Upload
        attach_btn = page.locator('[data-testid="attach-file-btn"]')
        expect(attach_btn).to_be_visible()
        ab_box = attach_btn.bounding_box()
        assert ab_box is not None and ab_box['height'] > 20, "Attach button bounding box invalid"
        print(f"  ✅ Attach file button (paperclip) visible: {ab_box}")

        # Test attaching a sample file
        test_file_path = "/tmp/test_agent_script.py"
        with open(test_file_path, "w", encoding="utf-8") as f:
            f.write('def hello_nexus():\n    """Test function for Nexus AI"""\n    return "AgentNexus Universal Studio"\n')

        file_input = page.locator('[data-testid="file-upload-input"]')
        file_input.set_input_files(test_file_path)
        time.sleep(1)

        # Verify attachment chip rendered
        attached_container = page.locator('[data-testid="attached-files-container"]')
        expect(attached_container).to_be_visible()
        assert "test_agent_script.py" in attached_container.inner_text()
        print("  ✅ Attached file chip displayed with filename and size")

        # Capture Desktop Screenshot with attachment chip
        desktop_shot = SCREENSHOTS_DIR / 'test_chat_mode_desktop.png'
        page.screenshot(path=str(desktop_shot), full_page=True)
        print(f"  📸 Saved desktop screenshot: {desktop_shot}")

        # Test sending prompt with attached file
        print("  Sending prompt with attached file in Chat Mode...")
        textarea = page.locator('textarea')
        expect(textarea).to_be_visible()
        textarea.fill("Что делает функция в прикрепленном файле? Ответь кратко в одном предложении.")
        textarea.press("Enter")
        time.sleep(2)

        # Verify message card appeared
        user_card = page.locator('[data-testid="user-card"]')
        expect(user_card.first).to_be_visible(timeout=8000)
        assistant_card = page.locator('[data-testid="assistant-card"]')
        expect(assistant_card.first).to_be_visible(timeout=8000)
        print("  ✅ Chat message and response delivered and displayed in conversation")

        # Wait for generation to finish and verify "в процессе" does NOT hang
        time.sleep(3)
        expect(page.locator('text="в процессе"')).not_to_be_visible(timeout=10000)
        print("  ✅ Confirmed status is done, no hanging 'в процессе' indicator")

        # Switch back to Projects mode
        print("  Switching back to Projects Mode...")
        projects_btn.click()
        time.sleep(1)
        expect(page.locator('[data-testid="projects-list-container"]')).to_be_visible()
        # Select first project if "Выберите проект" is shown to reveal PromptInput
        first_proj = page.locator('[data-testid^="select-project-"]').first
        if first_proj.is_visible():
            first_proj.click()
            time.sleep(1)
        expect(page.locator('[data-testid="engine-selector-btn"]')).to_be_visible()
        print("  ✅ Switched back to Projects Mode cleanly (engine selector restored)")

        ctx.close()

        # -------------------------------------------------------------
        # 2. Mobile Viewport (390x844 - iPhone 14 / modern mobile)
        # -------------------------------------------------------------
        print("\n📱 Step 2: Mobile Viewport (390x844)...")
        mob_ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True)
        mob_page = mob_ctx.new_page()

        mob_page.goto(BASE_URL)
        mob_page.wait_for_selector('input[type="text"]')
        mob_page.fill('input[type="text"]', login)
        mob_page.fill('input[type="password"]', password)
        mob_page.click('button[type="submit"]')
        mob_page.wait_for_selector('header', timeout=10000)
        time.sleep(1)

        # Open mobile drawer
        menu_btn = mob_page.locator('[data-testid="open-mobile-menu-btn"]')
        expect(menu_btn).to_be_visible()
        menu_btn.click()
        time.sleep(1)

        # Click AI Chat in mobile drawer
        mob_chat_btn = mob_page.locator('[data-testid="mode-chat-btn"]')
        expect(mob_chat_btn).to_be_visible()
        mob_chat_btn.click()
        time.sleep(1)

        # Close mobile drawer
        close_btn = mob_page.locator('button[title="Закрыть меню"]')
        if close_btn.is_visible():
            close_btn.click()
            time.sleep(1)

        # Verify mobile header and welcome screen
        mob_badge = mob_page.locator('[data-testid="chat-mode-model-badge"]')
        expect(mob_badge).to_be_visible()
        mb_box = mob_badge.bounding_box()
        assert mb_box is not None and mb_box['width'] > 30, "Mobile badge box invalid"
        print(f"  ✅ Mobile chat badge visible: {mb_box}")

        # Verify attach button in mobile view
        mob_attach_btn = mob_page.locator('[data-testid="attach-file-btn"]')
        expect(mob_attach_btn).to_be_visible()
        mab_box = mob_attach_btn.bounding_box()
        assert mab_box is not None and mab_box['height'] > 20, "Mobile attach button box invalid"
        print(f"  ✅ Mobile attach file button visible: {mab_box}")

        mobile_shot = SCREENSHOTS_DIR / 'test_chat_mode_mobile.png'
        mob_page.screenshot(path=str(mobile_shot), full_page=True)
        print(f"  📸 Saved mobile screenshot: {mobile_shot}")

        mob_ctx.close()
        browser.close()

    print("\n🎉 [Playwright] All Gemini 4 Chat Mode tests passed successfully!")

if __name__ == '__main__':
    test_gemini_chat_mode_e2e()
