import os
import time
import json
import requests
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

def test_pwa_and_mobile_scroll():
    login, password = load_credentials()

    print("\n--- 1. Testing Manifest & Assets via HTTP ---")
    manifest_res = requests.get(f"{BASE_URL}/manifest.json")
    assert manifest_res.status_code == 200, f"Manifest status code {manifest_res.status_code}"
    manifest_data = manifest_res.json()
    assert manifest_data.get("name") == "AgentNexus Studio"
    assert manifest_data.get("short_name") == "AgentNexus"
    assert manifest_data.get("display") == "standalone"
    assert len(manifest_data.get("icons", [])) >= 2, "Must have at least 192 and 512 icons"
    print("✓ Manifest verified:", json.dumps(manifest_data["icons"], indent=2))

    icon192_res = requests.get(f"{BASE_URL}/icons/icon-192.png")
    assert icon192_res.status_code == 200, "icon-192.png must return 200"
    assert len(icon192_res.content) > 1000, "icon-192.png must not be empty"

    icon512_res = requests.get(f"{BASE_URL}/icons/icon-512.png")
    assert icon512_res.status_code == 200, "icon-512.png must return 200"
    assert len(icon512_res.content) > 2000, "icon-512.png must not be empty"

    sw_res = requests.get(f"{BASE_URL}/sw.js")
    assert sw_res.status_code == 200, "sw.js must return 200"
    assert "addEventListener('fetch'" in sw_res.text or 'addEventListener("fetch"' in sw_res.text, "sw.js must have fetch event listener"
    print("✓ PWA Assets and Service Worker verified via HTTP")

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)

        # ----------------------------------------------------
        # Part 2: Mobile Viewport Verification (390 x 844)
        # ----------------------------------------------------
        print("\n--- 2. Testing Mobile Viewport (390x844) ---")
        context_mobile = browser.new_context(
            viewport={"width": 390, "height": 844},
            user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1"
        )
        page_mobile = context_mobile.new_page()

        # Login
        page_mobile.goto(BASE_URL)
        page_mobile.wait_for_selector('input[type="text"]')
        page_mobile.fill('input[type="text"]', login)
        page_mobile.fill('input[type="password"]', password)
        page_mobile.click('button[type="submit"]')
        page_mobile.wait_for_selector('header', timeout=10000)
        time.sleep(1.0)

        # Verify Service Worker registration in browser
        sw_registered = page_mobile.evaluate("""async () => {
            if (!('serviceWorker' in navigator)) return false;
            const reg = await navigator.serviceWorker.getRegistration();
            return !!reg;
        }""")
        print(f"Service Worker registered in browser: {sw_registered}")
        assert sw_registered is True, "Service Worker must be registered on page load"

        # Check manifest link in DOM
        manifest_link = page_mobile.locator("link[rel='manifest']").get_attribute("href")
        assert manifest_link == "/manifest.json", f"Manifest link href is {manifest_link}"
        print(f"✓ DOM Manifest link href: {manifest_link}")

        # Open mobile sidebar via hamburger button
        menu_btn = page_mobile.locator("[data-testid='open-mobile-menu-btn']")
        expect(menu_btn).to_be_visible()
        menu_btn.click()
        time.sleep(0.5)

        # Verify sidebar is open
        sidebar = page_mobile.locator("aside")
        expect(sidebar).to_be_visible()

        # Check scrollable container
        scroll_container = page_mobile.locator("[data-testid='sidebar-scrollable-content']")
        expect(scroll_container).to_be_visible()

        scroll_props = scroll_container.evaluate("""(el) => {
            const style = window.getComputedStyle(el);
            return {
                clientHeight: el.clientHeight,
                scrollHeight: el.scrollHeight,
                overflowY: style.overflowY,
                scrollTop: el.scrollTop
            };
        }""")
        print(f"Scroll container properties (top): {scroll_props}")
        assert scroll_props["overflowY"] in ["auto", "scroll"], f"overflowY must be auto or scroll, got {scroll_props['overflowY']}"
        assert scroll_props["scrollHeight"] > scroll_props["clientHeight"], f"scrollHeight ({scroll_props['scrollHeight']}px) must exceed clientHeight ({scroll_props['clientHeight']}px) so the user can scroll to see all elements!"

        # Measure brand header bounding box
        brand_box = page_mobile.locator("aside > div").first.bounding_box()
        assert brand_box is not None and brand_box["height"] >= 50, f"Brand header squished: {brand_box}"

        # Save screenshot before scroll
        shot_mobile_top = SCREENSHOTS_DIR / "pwa_mobile_sidebar_top.png"
        page_mobile.screenshot(path=str(shot_mobile_top))
        print(f"✓ Saved mobile top screenshot: {shot_mobile_top}")

        # Scroll the container to bottom
        scroll_container.evaluate("""(el) => {
            el.scrollTo({ top: el.scrollHeight, behavior: 'instant' });
        }""")
        time.sleep(0.5)

        scroll_props_after = scroll_container.evaluate("""(el) => {
            return {
                clientHeight: el.clientHeight,
                scrollHeight: el.scrollHeight,
                scrollTop: el.scrollTop
            };
        }""")
        print(f"Scroll container properties (scrolled): {scroll_props_after}")
        assert scroll_props_after["scrollTop"] > 50, "scrollTop should have increased after scrolling to bottom"

        # Check Server Health and Quotas are visible after scrolling
        server_widget = page_mobile.locator("[data-testid='sidebar-server-health-widget']")
        expect(server_widget).to_be_visible()

        server_box = server_widget.bounding_box()
        assert server_box is not None, "Server widget must have valid bounding box"
        assert server_box["height"] >= 30, f"Server widget squished: {server_box}"

        limits_widget = page_mobile.locator("[data-testid='usage-limits-panel']")
        expect(limits_widget).to_be_visible()

        # Footer must remain pinned and visible
        version_btn = page_mobile.locator("[data-testid='version-btn']")
        expect(version_btn).to_be_visible()
        v_box = version_btn.bounding_box()
        assert v_box is not None and v_box["height"] >= 16, f"Version button squished: {v_box}"

        # Save screenshot after scroll
        shot_mobile_scrolled = SCREENSHOTS_DIR / "pwa_mobile_sidebar_scrolled.png"
        page_mobile.screenshot(path=str(shot_mobile_scrolled))
        print(f"✓ Saved mobile scrolled screenshot: {shot_mobile_scrolled}")

        context_mobile.close()

        # ----------------------------------------------------
        # Part 3: Desktop Viewport Verification (1280 x 850)
        # ----------------------------------------------------
        print("\n--- 3. Testing Desktop Viewport (1280x850) ---")
        context_desktop = browser.new_context(viewport={"width": 1280, "height": 850})
        page_desktop = context_desktop.new_page()

        page_desktop.goto(BASE_URL)
        page_desktop.wait_for_selector('input[type="text"]')
        page_desktop.fill('input[type="text"]', login)
        page_desktop.fill('input[type="password"]', password)
        page_desktop.click('button[type="submit"]')
        page_desktop.wait_for_selector('header', timeout=10000)
        time.sleep(1.0)

        desktop_sidebar = page_desktop.locator("aside")
        expect(desktop_sidebar).to_be_visible()

        desktop_scroll = page_desktop.locator("[data-testid='sidebar-scrollable-content']")
        expect(desktop_scroll).to_be_visible()

        desktop_server = page_desktop.locator("[data-testid='sidebar-server-health-widget']")
        expect(desktop_server).to_be_visible()

        shot_desktop = SCREENSHOTS_DIR / "pwa_desktop_sidebar.png"
        page_desktop.screenshot(path=str(shot_desktop))
        print(f"✓ Saved desktop screenshot: {shot_desktop}")

        context_desktop.close()
        browser.close()

    print("\n✅ ALL PWA & MOBILE SIDEBAR SCROLL TESTS PASSED!")

if __name__ == "__main__":
    test_pwa_and_mobile_scroll()
