import time
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import subprocess

ENV_FILE = Path(__file__).resolve().parent.parent / '.env'
SCREENSHOTS_DIR = Path(__file__).resolve().parent / 'screenshots'
SCREENSHOTS_DIR.mkdir(parents=True, exist_ok=True)
REPO_ROOT = Path(__file__).resolve().parent.parent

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

def test_git_manager():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    print("\n📦 [Playwright] Starting In-app Git Manager E2E Test Suite...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = context.new_page()

        # Auto-accept confirm dialog for discard
        page.on('dialog', lambda dialog: dialog.accept())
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

        # 3. Open Files & Git Modal
        print("  3. Opening Files & Git Modal...")
        files_btn = page.locator('[data-testid="open-files-btn"]')
        expect(files_btn).to_be_visible()
        files_btn.click()
        page.wait_for_selector('[data-testid="project-files-modal"]', timeout=8000)
        modal = page.locator('[data-testid="project-files-modal"]')
        expect(modal).to_be_visible()

        # 4. Switch to Git Tab
        print("  4. Switching to Git Manager & Diff tab...")
        git_tab_btn = modal.locator('[data-testid="tab-git"]')
        expect(git_tab_btn).to_be_visible()
        git_tab_btn.click()
        time.sleep(0.5)

        # Verify toolbar elements
        expect(modal.locator('[data-testid="git-refresh-btn"]')).to_be_visible()
        expect(modal.locator('[data-testid="git-push-btn"]')).to_be_visible()
        print("     ✓ Git toolbar visible with branch badge, Refresh and Push buttons")

        # 5. Create a temporary untracked file to test Commit & Discard
        print("  5. Testing Git Commit flow...")
        dummy_file = REPO_ROOT / 'tests' / 'dummy_git_test.txt'
        dummy_file.write_text("Hello git manager test content\n", encoding='utf-8')

        # Refresh Git status
        modal.locator('[data-testid="git-refresh-btn"]').click()
        time.sleep(0.8)

        # Check that commit input and discard button appeared
        commit_input = modal.locator('[data-testid="git-commit-input"]')
        expect(commit_input).to_be_visible()
        commit_btn = modal.locator('[data-testid="git-commit-btn"]')
        expect(commit_btn).to_be_visible()
        discard_btn = modal.locator('[data-testid="git-discard-btn"]')
        expect(discard_btn).to_be_visible()

        # Perform commit
        commit_input.fill("test: temporary dummy commit via in-app git manager")
        commit_btn.click()
        time.sleep(1.0)

        # Verify success message and clean status
        expect(modal.locator('text=Коммит успешно создан')).to_be_visible()
        expect(modal.locator('text=Рабочая ветка чиста')).to_be_visible()
        print("     ✓ Commit created successfully via in-app UI")

        # Reset the temporary dummy commit and test Discard
        print("  6. Testing Git Discard flow...")
        subprocess.run(['git', 'reset', 'HEAD~1'], cwd=str(REPO_ROOT), check=True)
        # Now dummy_file is untracked again
        modal.locator('[data-testid="git-refresh-btn"]').click()
        time.sleep(0.8)

        expect(modal.locator('text=dummy_git_test.txt')).to_be_visible()
        discard_btn = modal.locator('[data-testid="git-discard-btn"]')
        discard_btn.click()
        time.sleep(1.0)

        # Verify discard notification and file deletion
        expect(modal.locator('text=Все незакоммиченные изменения отменены')).to_be_visible()
        assert not dummy_file.exists(), "Discarded file still exists on disk!"
        print("     ✓ Discard unstaged changes executed cleanly")

        # Screenshot Desktop modal
        page.screenshot(path=str(SCREENSHOTS_DIR / "git_manager_desktop.png"))

        # 7. Mobile Layout Check (390x844)
        print("  7. Checking Mobile Layout (390x844)...")
        page.set_viewport_size({'width': 390, 'height': 844})
        time.sleep(0.5)
        expect(modal).to_be_visible()
        modal_content = modal.locator('> div')
        modal_box = modal_content.bounding_box()
        assert modal_box is not None and modal_box['width'] <= 390, f"Modal overflows mobile screen: {modal_box}"

        # Verify close button is visible and within screen boundary
        close_btn = modal.locator('[data-testid="close-files-modal-btn"]')
        expect(close_btn).to_be_visible()
        close_box = close_btn.bounding_box()
        assert close_box is not None, "Close button bounding box is None"
        assert close_box['x'] + close_box['width'] <= 390, f"Close button pushed off-screen: {close_box}"
        print(f"     ✓ Close button visible on Mobile at x={close_box['x']}, w={close_box['width']}px")

        page.screenshot(path=str(SCREENSHOTS_DIR / "git_manager_mobile.png"))
        print(f"     ✓ Git Manager fits mobile screen cleanly: w={modal_box['width']}px")

        # 8. Close Modal directly on Mobile
        print("  8. Closing modal on Mobile...")
        close_btn.click()
        time.sleep(0.5)
        expect(page.locator('[data-testid="project-files-modal"]')).not_to_be_visible()
        print("     ✓ Modal closed cleanly on mobile viewport")

        # Ensure no uncaught JS errors
        critical_errors = [e for e in errors if 'favicon' not in e and '404' not in e]
        assert len(critical_errors) == 0, f"Encountered JS errors: {critical_errors}"

        browser.close()
        print("✓ [Playwright] All In-app Git Manager E2E checks passed successfully!\n")

if __name__ == '__main__':
    test_git_manager()
