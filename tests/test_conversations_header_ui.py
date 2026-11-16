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

def test_conversations_header():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🎨 [Playwright] Starting Conversations Header Visual UI Test...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # -------------------------------------------------------------
        # Desktop Test (1280x850)
        # -------------------------------------------------------------
        print("\n🖥️  Step 1: Desktop Viewport (1280x850)")
        desktop_ctx = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = desktop_ctx.new_page()

        page.goto(base_url)
        page.wait_for_selector('input[type="text"]')
        page.fill('input[type="text"]', login)
        page.fill('input[type="password"]', password)
        page.click('button[type="submit"]')
        page.wait_for_selector('header', timeout=10000)

        # Select first project
        proj_btn = page.locator('button:has-text("AgentNexus Studio")').first
        expect(proj_btn).to_be_visible(timeout=8000)
        proj_btn.click()
        time.sleep(0.5)

        section = page.locator('[data-testid="conversations-sidebar-section"]')
        expect(section).to_be_visible()

        title_span = section.locator('span[title="Сессии диалогов выбранного проекта"]').first
        expect(title_span).to_be_visible()

        new_btn = page.locator('[data-testid="new-conversation-btn"]')
        wt_btn = page.locator('[data-testid="new-worktree-btn"]')

        expect(new_btn).to_be_visible()
        expect(wt_btn).to_be_visible()

        title_box = title_span.bounding_box()
        new_box = new_btn.bounding_box()
        wt_box = wt_btn.bounding_box()

        print(f"  Title Box: {title_box}")
        print(f"  New Btn Box: {new_box}")
        print(f"  Worktree Btn Box: {wt_box}")

        assert title_box is not None and new_box is not None and wt_box is not None

        # Check that title height is a SINGLE line (around 16-20px), NOT 2 lines (>= 30px)
        assert title_box['height'] < 25, f"Title wrapped into multiple lines: height={title_box['height']}"
        print(f"  ✓ Confirmed title is single line: height={title_box['height']}px")

        # Check horizontal clearance between Title right edge and New Btn left edge
        title_right = title_box['x'] + title_box['width']
        new_left = new_box['x']
        gap = new_left - title_right
        print(f"  ✓ Horizontal gap between title and buttons: {gap:.1f}px")
        assert gap >= 5, f"Insufficient gap or overlap: {gap}px"

        # Check that new_box and wt_box are on the same vertical line
        assert abs(new_box['y'] - wt_box['y']) < 5, f"Buttons not vertically aligned: {new_box['y']} vs {wt_box['y']}"
        print(f"  ✓ Confirmed buttons on same row: new_y={new_box['y']}, wt_y={wt_box['y']}")

        # Screenshot of the sidebar
        sidebar = page.locator('aside').first
        sidebar.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_conversations_header_desktop.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_conversations_header_desktop.png'}")
        desktop_ctx.close()

        # -------------------------------------------------------------
        # Mobile Test (390x844)
        # -------------------------------------------------------------
        print("\n📱 Step 2: Mobile Viewport (390x844)")
        m_ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        m_page = m_ctx.new_page()

        m_page.goto(f"{base_url}/?project=project-management")
        m_page.wait_for_selector('input[type="text"]')
        m_page.fill('input[type="text"]', login)
        m_page.fill('input[type="password"]', password)
        m_page.click('button[type="submit"]')
        m_page.wait_for_selector('header', timeout=10000)
        time.sleep(1)

        hamburger = m_page.locator('button[aria-label="Открыть список проектов"]')
        if hamburger.is_visible():
            hamburger.click()
            time.sleep(0.5)

            m_title_span = m_page.locator('span[title="Сессии диалогов выбранного проекта"]').first
            expect(m_title_span).to_be_visible()
            m_title_box = m_title_span.bounding_box()
            assert m_title_box is not None
            assert m_title_box['height'] < 25, f"Mobile title wrapped into multiple lines: height={m_title_box['height']}"
            print(f"  ✓ Mobile title is single line: height={m_title_box['height']}px")

            m_new_btn = m_page.locator('[data-testid="new-conversation-btn"]')
            m_new_box = m_new_btn.bounding_box()
            assert m_new_box is not None
            m_gap = m_new_box['x'] - (m_title_box['x'] + m_title_box['width'])
            print(f"  ✓ Mobile clearance: {m_gap:.1f}px")
            assert m_gap >= 8, f"Mobile overlap: {m_gap}px"

            m_page.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_conversations_header_mobile.png"))
            print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_conversations_header_mobile.png'}")

        m_ctx.close()
        browser.close()

    print("\n🎉 ALL CONVERSATIONS HEADER VISUAL CHECKS PASSED 100%!")
    return True

if __name__ == '__main__':
    success = test_conversations_header()
    exit(0 if success else 1)
