import time
import json
import urllib.request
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

def test_server_metrics_api(base_url, login, password):
    print("\n[API Test] Verifying /api/system/metrics endpoint...")

    # 1. Login to get token
    login_data = json.dumps({"login": login, "password": password}).encode('utf-8')
    req = urllib.request.Request(
        f"{base_url}/api/auth/login",
        data=login_data,
        headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req) as res:
        token = json.loads(res.read())["token"]
        print("  ✓ Authenticated and obtained JWT session token")

    # 2. Unauthorized request must fail
    try:
        req = urllib.request.Request(f"{base_url}/api/system/metrics")
        urllib.request.urlopen(req)
        assert False, "Unauthorized metrics call must fail!"
    except urllib.error.HTTPError as e:
        assert e.code == 401
        print("  ✓ Correctly rejected unauthenticated request (401)")

    # 3. Authenticated metrics call
    req = urllib.request.Request(
        f"{base_url}/api/system/metrics",
        headers={"Authorization": f"Bearer {token}"}
    )
    with urllib.request.urlopen(req) as res:
        data = json.loads(res.read())
        assert data.get("success") is True, f"Response: {data}"
        m = data["metrics"]
        assert "cpu" in m and "usagePercent" in m["cpu"]
        assert "memory" in m and "usagePercent" in m["memory"]
        assert "disk" in m and "usagePercent" in m["disk"]
        assert "network" in m and "formattedRxSpeed" in m["network"]
        assert "os" in m and "hostname" in m["os"]
        assert "topProcesses" in m and len(m["topProcesses"]) > 0

        print(f"  ✓ Metrics valid: Host={m['os']['hostname']}, CPU={m['cpu']['usagePercent']}%, RAM={m['memory']['usagePercent']}%, Disk={m['disk']['usagePercent']}%, TopProcs={len(m['topProcesses'])}")

def test_server_metrics_ui():
    login, password = load_credentials()
    base_url = "http://127.0.0.1:3050"
    errors = []

    test_server_metrics_api(base_url, login, password)

    print("\n🖥️  [UI Test] Starting Playwright Visual Validation for MobaXterm Server Monitor...")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # -------------------------------------------------------------
        # 1. Desktop Test (1280x850)
        # -------------------------------------------------------------
        print("\n  Step 1: Desktop Viewport (1280x850)...")
        ctx = browser.new_context(viewport={'width': 1280, 'height': 850})
        page = ctx.new_page()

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

        # -------------------------------------------------------------
        # Part A: Sidebar Server Health Widget (Variant 3)
        # -------------------------------------------------------------
        print("  1.1 Verifying Sidebar Server Health Widget...")
        sidebar_widget = page.locator('[data-testid="sidebar-server-health-widget"]')
        expect(sidebar_widget).to_be_visible(timeout=8000)
        s_box = sidebar_widget.bounding_box()
        assert s_box is not None, "Sidebar widget box is None"
        print(f"     ✓ Sidebar Server Health Widget visible ({s_box['width']}x{s_box['height']}px)")

        # Verify panel is expanded by default with CPU, RAM, Disk
        sidebar_panel = page.locator('[data-testid="sidebar-server-metrics-panel"]')
        expect(sidebar_panel).to_be_visible(timeout=5000)
        expect(sidebar_panel.locator('text=CPU')).to_be_visible()
        expect(sidebar_panel.locator('text=RAM')).to_be_visible()
        expect(sidebar_panel.locator('text=Диск')).to_be_visible()
        print("     ✓ CPU, RAM, Disk progress bars visible in Sidebar")

        page.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_server_metrics_desktop.png"))
        print(f"     📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_server_metrics_desktop.png'}")

        # Open details modal from Sidebar
        sidebar_details_btn = page.locator('[data-testid="sidebar-server-details-btn"]')
        expect(sidebar_details_btn).to_be_visible()
        sidebar_details_btn.click()
        modal = page.locator('[data-testid="metrics-details-modal"]')
        expect(modal).to_be_visible(timeout=5000)
        print("     ✓ Opened Server Diagnostics modal from Sidebar")
        modal.locator('button[title="Закрыть"]').click()
        time.sleep(0.3)
        expect(modal).not_to_be_visible()

        # -------------------------------------------------------------
        # Part B: Terminal Drawer Server Monitoring Bar (Variant 2/3)
        # -------------------------------------------------------------
        print("  1.2 Verifying Terminal Drawer Server Monitoring Bar...")
        term_btn = page.locator('[data-testid="toggle-terminal-btn"]')
        expect(term_btn).to_be_visible()
        term_btn.click()

        drawer = page.locator('[data-testid="terminal-drawer"]')
        expect(drawer).to_be_visible(timeout=8000)
        print("     ✓ Terminal Drawer opened")

        # Check MobaXterm Server Metrics Bar
        metrics_bar = page.locator('[data-testid="terminal-server-metrics-bar"]')
        expect(metrics_bar).to_be_visible(timeout=8000)
        bar_box = metrics_bar.bounding_box()
        assert bar_box is not None, "Metrics bar bounding box is None"
        assert bar_box['height'] >= 24, f"Metrics bar squished: height={bar_box['height']}"
        assert bar_box['width'] >= 500, f"Metrics bar width too small: width={bar_box['width']}"
        print(f"     ✓ MobaXterm Server Metrics Bar visible ({bar_box['width']}x{bar_box['height']}px)")

        # Verify key metrics elements
        cpu_el = page.locator('[data-testid="metric-cpu"]')
        ram_el = page.locator('[data-testid="metric-ram"]')
        disk_el = page.locator('[data-testid="metric-disk"]')
        net_el = page.locator('[data-testid="metric-net"]')

        expect(cpu_el).to_be_visible()
        expect(ram_el).to_be_visible()
        expect(disk_el).to_be_visible()
        expect(net_el).to_be_visible()

        print(f"  ✓ CPU Metric: '{cpu_el.text_content().strip()}'")
        print(f"  ✓ RAM Metric: '{ram_el.text_content().strip()}'")
        print(f"  ✓ Disk Metric: '{disk_el.text_content().strip()}'")
        print(f"  ✓ Net Metric: '{net_el.text_content().strip()}'")

        # Test toggle button (Hide / Show)
        toggle_btn = page.locator('[data-testid="toggle-metrics-btn"]')
        expect(toggle_btn).to_be_visible()
        toggle_btn.click()
        time.sleep(0.3)
        assert metrics_bar.count() == 0 or not metrics_bar.is_visible(), "Metrics bar must hide on toggle"
        print("  ✓ Toggle button successfully hid metrics bar")

        toggle_btn.click()
        time.sleep(0.3)
        expect(metrics_bar).to_be_visible()
        print("  ✓ Toggle button successfully restored metrics bar")

        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_server_metrics_desktop.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'terminal_server_metrics_desktop.png'}")

        # Open Details Modal
        details_btn = page.locator('[data-testid="metrics-details-btn"]')
        expect(details_btn).to_be_visible()
        details_btn.click()

        modal = page.locator('[data-testid="metrics-details-modal"]')
        expect(modal).to_be_visible(timeout=5000)
        expect(modal.locator('text=Диагностика сервера')).to_be_visible()
        expect(modal.locator('text=Процессор (CPU)')).to_be_visible()
        expect(modal.locator('text=Память (RAM)')).to_be_visible()
        expect(modal.locator('text=Активные процессы')).to_be_visible()
        print("  ✓ Server Diagnostics Modal opened and verified")

        page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_server_metrics_modal.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'terminal_server_metrics_modal.png'}")

        # Close modal
        close_btn = modal.locator('button[title="Закрыть"]')
        close_btn.click()
        time.sleep(0.3)
        expect(modal).not_to_be_visible()
        print("  ✓ Modal closed cleanly")

        ctx.close()

        # -------------------------------------------------------------
        # 2. Mobile Test (390x844)
        # -------------------------------------------------------------
        print("\n  Step 2: Mobile Viewport (390x844)...")
        m_ctx = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        m_page = m_ctx.new_page()

        m_page.goto(f"{base_url}/?project=project-management")
        m_page.wait_for_selector('input[type="text"]')
        m_page.fill('input[type="text"]', login)
        m_page.fill('input[type="password"]', password)
        m_page.click('button[type="submit"]')
        m_page.wait_for_selector('header', timeout=10000)

        # 2.1 Verify Mobile Sidebar Server Widget
        time.sleep(1)
        hamburger = m_page.locator('button[aria-label="Открыть список проектов"]')
        if hamburger.is_visible():
            hamburger.click()
            time.sleep(0.5)
            m_sidebar_widget = m_page.locator('[data-testid="sidebar-server-health-widget"]')
            expect(m_sidebar_widget).to_be_visible(timeout=5000)
            m_s_box = m_sidebar_widget.bounding_box()
            assert m_s_box is not None, "Mobile sidebar widget box is None"
            assert m_s_box['width'] <= 300, f"Mobile sidebar widget too wide: {m_s_box['width']}"
            print(f"  ✓ Mobile Sidebar Server Widget visible ({m_s_box['width']}x{m_s_box['height']}px)")
            m_page.screenshot(path=str(SCREENSHOTS_DIR / "sidebar_server_metrics_mobile.png"))
            print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'sidebar_server_metrics_mobile.png'}")

            # Close mobile sidebar
            m_close_sidebar = m_page.locator('button[title="Закрыть меню"]')
            if m_close_sidebar.is_visible():
                m_close_sidebar.click()
                time.sleep(0.4)

        # 2.2 Open Terminal on Mobile
        m_term_btn = m_page.locator('[data-testid="toggle-terminal-btn"]')
        expect(m_term_btn).to_be_visible()
        m_term_btn.click()

        m_drawer = m_page.locator('[data-testid="terminal-drawer"]')
        expect(m_drawer).to_be_visible(timeout=8000)

        m_bar = m_page.locator('[data-testid="terminal-server-metrics-bar"]')
        expect(m_bar).to_be_visible(timeout=8000)
        m_cpu = m_page.locator('[data-testid="metric-cpu"]')
        m_ram = m_page.locator('[data-testid="metric-ram"]')
        m_disk = m_page.locator('[data-testid="metric-disk"]')

        expect(m_cpu).to_be_visible()
        expect(m_ram).to_be_visible()
        expect(m_disk).to_be_visible()

        m_bar_box = m_bar.bounding_box()
        print(f"  ✓ Mobile metrics bar visible: {m_bar_box['width']}x{m_bar_box['height']}px")
        print(f"  ✓ Mobile CPU: '{m_cpu.text_content().strip()}'")
        print(f"  ✓ Mobile RAM: '{m_ram.text_content().strip()}'")
        print(f"  ✓ Mobile Disk: '{m_disk.text_content().strip()}'")

        m_page.screenshot(path=str(SCREENSHOTS_DIR / "terminal_server_metrics_mobile.png"))
        print(f"  📸 Saved screenshot: {SCREENSHOTS_DIR / 'terminal_server_metrics_mobile.png'}")

        m_ctx.close()
        browser.close()

    print("\n🎉 ALL SERVER METRICS API & VISUAL UI CHECKS PASSED 100%!")
    return True

if __name__ == '__main__':
    success = test_server_metrics_ui()
    exit(0 if success else 1)
