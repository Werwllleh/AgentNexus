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

def test_chat_image_display_and_download():
    login, password = load_credentials()
    print("\n🖼️ [Playwright] Starting Chat Image Display & Download E2E Verification...")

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

        # Switch to AI Chat
        chat_btn = page.locator('[data-testid="mode-chat-btn"]')
        expect(chat_btn).to_be_visible()
        chat_btn.click()

        # Wait for conversation list to load and select corgi session
        page.wait_for_selector('[data-testid="conversation-item"]', timeout=10000)
        corgi_conv = page.locator('button[data-testid="conversation-item"]:has-text("Поменяй собаку на корги")')
        expect(corgi_conv).to_be_visible()
        corgi_conv.click()
        time.sleep(1.5)

        # 1. Verify User attached image tray
        user_tray = page.locator('[data-testid="user-attachments-tray"]')
        expect(user_tray).to_be_visible()
        user_img = user_tray.locator('img')
        expect(user_img).to_be_visible()
        user_src = user_img.get_attribute('src')
        assert user_src and "/api/chats/uploads/" in user_src, f"Invalid user image src: {user_src}"
        
        # Verify image actually loaded in browser (naturalWidth > 0)
        is_user_img_loaded = page.evaluate("(img) => img.complete && img.naturalWidth > 0", user_img.element_handle())
        assert is_user_img_loaded, "User attached image failed to load in browser"
        print(f"  ✅ User uploaded image loaded successfully: {user_src}")

        # 2. Verify Assistant generated image card
        img_card = page.locator('.chat-image-card')
        expect(img_card.first).to_be_visible()
        card_box = img_card.first.bounding_box()
        assert card_box is not None and card_box['height'] > 100, f"Image card box invalid: {card_box}"
        print(f"  ✅ Assistant image card visible: {card_box}")

        asst_img = img_card.locator('img').first
        expect(asst_img).to_be_visible()
        asst_src = asst_img.get_attribute('src')
        assert asst_src and "/api/chats/uploads/corgi_in_cap_and_glasses.jpg" in asst_src, f"Invalid asst img src: {asst_src}"

        # Verify assistant image loaded (naturalWidth > 0)
        is_asst_img_loaded = page.evaluate("(img) => img.complete && img.naturalWidth > 0", asst_img.element_handle())
        assert is_asst_img_loaded, "Assistant generated corgi image failed to load in browser"
        print(f"  ✅ Assistant generated corgi image loaded and displayed: {asst_src}")

        # 3. Verify Download Buttons exist
        download_links = img_card.locator('a[download]')
        assert download_links.count() >= 1, "Missing download link for assistant image"
        download_href = download_links.first.get_attribute('href')
        assert download_href and "download=true" in download_href, f"Invalid download href: {download_href}"
        print(f"  ✅ Download button verified: {download_href}")

        # Capture Desktop Screenshot
        desktop_shot = SCREENSHOTS_DIR / 'test_corgi_image_display_desktop.png'
        page.screenshot(path=str(desktop_shot), full_page=True)
        print(f"  📸 Saved desktop image screenshot: {desktop_shot}")

        ctx.close()

        # -------------------------------------------------------------
        # 2. Mobile Viewport (390x844)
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

        # Click AI Chat
        mob_chat_btn = mob_page.locator('[data-testid="mode-chat-btn"]')
        expect(mob_chat_btn).to_be_visible()
        mob_chat_btn.click()

        # Click on corgi session (which automatically closes mobile drawer)
        mob_page.wait_for_selector('[data-testid="conversation-item"]', timeout=10000)
        mob_corgi_conv = mob_page.locator('button[data-testid="conversation-item"]:has-text("Поменяй собаку на корги")')
        expect(mob_corgi_conv).to_be_visible()
        mob_corgi_conv.click()
        time.sleep(1.5)

        # Verify assistant image visible on mobile
        mob_img_card = mob_page.locator('.chat-image-card')
        expect(mob_img_card.first).to_be_visible()
        mob_card_box = mob_img_card.first.bounding_box()
        assert mob_card_box is not None and mob_card_box['height'] > 80, f"Mobile image card invalid: {mob_card_box}"
        print(f"  ✅ Mobile image card visible: {mob_card_box}")

        mob_asst_img = mob_img_card.locator('img').first
        expect(mob_asst_img).to_be_visible()
        is_mob_asst_loaded = mob_page.evaluate("(img) => img.complete && img.naturalWidth > 0", mob_asst_img.element_handle())
        assert is_mob_asst_loaded, "Assistant image failed to load on mobile"
        print(f"  ✅ Assistant generated corgi image loaded on mobile")

        mobile_shot = SCREENSHOTS_DIR / 'test_corgi_image_display_mobile.png'
        mob_page.screenshot(path=str(mobile_shot), full_page=True)
        print(f"  📸 Saved mobile image screenshot: {mobile_shot}")

        mob_ctx.close()
        browser.close()

    print("\n🎉 [Playwright] All Chat Image Display & Download tests passed successfully!")

if __name__ == '__main__':
    test_chat_image_display_and_download()
