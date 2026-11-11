import time
import uuid
import sqlite3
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

def test_git_worktrees():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n🌲 [Playwright] Starting Git Worktree E2E Test Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        # Listen for errors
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

        # 2. Select Project
        print("  2. Selecting AgentNexus Studio project...")
        proj_btn = page.locator('button:has-text("AgentNexus Studio")').first
        expect(proj_btn).to_be_visible(timeout=8000)
        proj_btn.click()
        time.sleep(0.5)

        # 3. Check Worktree button in Sidebar
        print("  3. Verifying Worktree button in Sidebar...")
        wt_btn = page.locator('[data-testid="new-worktree-btn"]')
        expect(wt_btn).to_be_visible()
        box = wt_btn.bounding_box()
        assert box is not None and box['height'] > 18 and box['width'] > 40, f"Invalid button dimensions: {box}"
        print(f"     ✓ Worktree button visible and has dimensions {box['width']}x{box['height']}px")

        # 4. Open Create Worktree Modal
        print("  4. Opening Create Worktree modal...")
        wt_btn.click()
        page.wait_for_selector('h2:has-text("Новый Git Worktree")')
        modal_title = page.locator('h2:has-text("Новый Git Worktree")')
        expect(modal_title).to_be_visible()

        test_branch = f"task/test-e2e-{uuid.uuid4().hex[:6]}"
        test_title = f"Тестовая фича {test_branch}"

        branch_input = page.locator('input[placeholder="task/feature-name"]')
        expect(branch_input).to_be_visible()
        branch_input.fill(test_branch)

        title_input = page.locator('input[placeholder*="Рефакторинг шапки"]')
        expect(title_input).to_be_visible()
        title_input.fill(test_title)

        # Desktop screenshot of modal
        page.screenshot(path=str(SCREENSHOTS_DIR / "worktree_modal_desktop.png"))

        # 5. Submit Worktree creation
        print("  5. Submitting Worktree creation form...")
        page.click('button:has-text("Создать Worktree")')
        time.sleep(1.5)

        # 6. Verify worktree badge in header
        print("  6. Verifying Worktree badge and actions in ChatArea...")
        wt_badge = page.locator('[data-testid="worktree-header-badge"]')
        expect(wt_badge).to_be_visible(timeout=10000)
        expect(wt_badge).to_contain_text(test_branch)

        merge_btn = page.locator('[data-testid="merge-worktree-btn"]')
        expect(merge_btn).to_be_visible()

        discard_btn = page.locator('[data-testid="discard-worktree-btn"]')
        expect(discard_btn).to_be_visible()

        # Check worktree conversation in sidebar
        sidebar_conv = page.locator(f'[data-testid="conversation-item"]:has-text("{test_branch}")').first
        expect(sidebar_conv).to_be_visible()

        # Screenshot of created worktree session
        page.screenshot(path=str(SCREENSHOTS_DIR / "worktree_session_desktop.png"))

        # 7. Mobile Viewport Verification (390x844)
        print("  7. Verifying Mobile Layout (390x844)...")
        page.set_viewport_size({'width': 390, 'height': 844})
        time.sleep(0.5)

        # Check mobile header has worktree badge
        m_badge = page.locator('[data-testid="worktree-header-badge"]')
        expect(m_badge).to_be_visible()
        page.screenshot(path=str(SCREENSHOTS_DIR / "worktree_mobile.png"))
        print("     ✓ Mobile header displays Worktree badge correctly")

        # Restore desktop viewport
        page.set_viewport_size({'width': 1280, 'height': 850})
        time.sleep(0.5)

        # 8. Clean up: Discard the test worktree
        print("  8. Cleaning up test worktree...")
        page.on('dialog', lambda dialog: dialog.accept())
        discard_btn.click()
        time.sleep(1.5)

        # Ensure no uncaught browser errors
        critical_errors = [e for e in errors if 'favicon' not in e and '404' not in e]
        assert len(critical_errors) == 0, f"Encountered JS errors: {critical_errors}"

        browser.close()
        print("✓ [Playwright] All Git Worktree E2E checks passed successfully!\n")

if __name__ == '__main__':
    test_git_worktrees()
