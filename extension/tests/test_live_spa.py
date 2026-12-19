"""Local-only HTTPS BookMyShow SPA fixture for the production MV3 adapter.

Run against an already built extension: python tests/test_live_spa.py
No external traffic is possible: all hostnames resolve to failure except the
fixture hostname, which resolves to this process's loopback TLS server.
"""
import argparse
import http.server
import ssl
import subprocess
import tempfile
import threading
import time
from pathlib import Path

from selenium import webdriver
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait
from test_extension import EXT_DIST, describe

FIXTURE = Path(__file__).with_name('live_spa_fixture.html')

class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        data = FIXTURE.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def log_message(self, *_args):
        pass

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--trials', type=int, default=3)
    parser.add_argument('--headed', action='store_true')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', str(root/'key.pem'), '-out', str(root/'cert.pem'), '-days', '1', '-subj', '/CN=in.bookmyshow.com'], check=True, capture_output=True)
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(root/'cert.pem', root/'key.pem')
        server.socket = context.wrap_socket(server.socket, server_side=True)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = 'https://in.bookmyshow.com'
        listing_path = '/cinemas/hyderabad/test-cinema/buytickets/TEST/20261221'
        opts = webdriver.ChromeOptions()
        if not args.headed: opts.add_argument('--headless')
        opts.add_argument(f'--user-data-dir={root / "profile"}')
        opts.add_argument(f'--host-resolver-rules=MAP in.bookmyshow.com 127.0.0.1:{server.server_port}, MAP * ~NOTFOUND')
        opts.add_argument('--no-proxy-server')
        opts.add_argument('--ignore-certificate-errors')
        opts.enable_webextensions = True
        opts.enable_bidi = True
        browser = webdriver.Chrome(options=opts, service=Service())
        try:
            extension_id = browser.webextension.install(path=str(EXT_DIST))['extension']
            timings, extension_timings = [], []
            scenarios = [('success', '')] * args.trials + [
                ('manual_terms', ''), ('emptyContact', '?emptyContact=1'),
                ('mismatch', '?mismatch=1'), ('overBudget', '?overBudget=1'),
                ('manual_start', '')]
            for trial, (scenario, query) in enumerate(scenarios):
                listing_url = origin + listing_path + query
                browser.get(listing_url)
                booking = browser.current_window_handle
                browser.switch_to.new_window('tab')
                browser.get(f'chrome-extension://{extension_id}/sidepanel/index.html')
                panel = browser.current_window_handle
                start = time.perf_counter()
                result = browser.execute_async_script('''
                    const listingUrl=arguments[0], scenario=arguments[1], done=arguments[arguments.length-1];
                    (async()=>{
                      const tab=(await chrome.tabs.query({})).find(t=>t.url===listingUrl);
                      const listing=await chrome.runtime.sendMessage({type:'PANEL_READ_LISTING',tabId:tab.id});
                      if (!listing.ok || !listing.listing?.shows.length) throw Error('Listing not read: '+JSON.stringify(listing));
                      const show=listing.listing.shows[0];
                      const wish={id:'fixture',platform:'bookmyshow',movieTitle:show.title,city:show.city,venue:show.venue,branch:show.branch,date:show.date,showtime:show.timeText,language:show.language,format:show.format,quantity:2,preferredCategories:['Executive'],preferredRows:['H'],preferredSeatIds:['H04','H05'],budgetPaise:100000,listingUrl};
                      const saved=await chrome.runtime.sendMessage({type:'PANEL_SAVE_WISH',wish});
                      const settings=await chrome.runtime.sendMessage({type:'PANEL_UPDATE_SETTINGS',settings:{useNativeBridge:false,autoAdvanceLive:scenario!=='manual_start',autoAcceptTermsLive:true,autoContinueContactLive:false,desktopNotifications:false}});
                      const run=await chrome.runtime.sendMessage({type:'PANEL_RUN_CONTROL',tabId:tab.id,command:'START',payload:{wishId:'fixture',reviewTerms:scenario==='manual_terms',continueContact:true}});
                      done({saved,settings,run,tabId:tab.id});
                    })().catch(e=>done({error:String(e)}));
                ''', listing_url, scenario)
                assert not result.get('error'), result
                assert result['run'].get('ok'), result
                tab_id = result['tabId']
                def state(d):
                    return d.execute_async_script("const done=arguments[arguments.length-1]; chrome.runtime.sendMessage({type:'PANEL_GET_STATE',tabId:arguments[0],includeTimings:false}).then(done)", tab_id).get('activeRun') or {}
                def reached(d):
                    run = state(d)
                    if scenario == 'success':
                        return run if run.get('phase') == 'HUMAN_CONTROL' and run.get('pageKind') == 'CHECKOUT' and run.get('handoffReady') is True else False
                    if scenario == 'manual_start':
                        return run if run.get('matchedShow') and time.perf_counter() - start > 1 else False
                    if scenario == 'manual_terms':
                        return run if run.get('pageKind') == 'TERMS' and run.get('phase') == 'WAITING_USER' else False
                    if scenario == 'emptyContact':
                        return run if run.get('pageKind') == 'CONTACT' and not run.get('handoffReady') else False
                    return run if run.get('pageKind') == 'CHECKOUT' and not run.get('handoffReady') and run.get('phase') != 'RUNNING' else False
                try:
                    run = WebDriverWait(browser, 15, poll_frequency=.1).until(reached)
                except Exception:
                    print('FAILED state:', state(browser), flush=True)
                    browser.switch_to.window(booking)
                    print('counts:', browser.execute_script('return window.counts'), 'body:', browser.find_element('tag name','body').text[:500], flush=True)
                    raise
                browser.switch_to.window(booking)
                counts = browser.execute_script('return window.counts')
                assert not counts.get('wrongPay'), counts
                if scenario == 'success':
                    timings.append((time.perf_counter()-start)*1000)
                    assert run['totalPaise'] == 65000 and run['selectedSeats'] == ['H04', 'H05'], run
                    assert counts.get('category') == counts.get('row') == 1, counts
                    assert all(counts.get(k)==1 for k in ['show','quantity','select','seat-H04','seat-H05','pay','terms','food','contact']), counts
                    assert browser.execute_script("return document.querySelectorAll('input[type=radio]').length") == 2
                elif scenario == 'manual_start':
                    assert not counts.get('show'), counts
                elif scenario == 'manual_terms':
                    assert counts.get('pay') == 1 and not counts.get('terms'), counts
                    # The site may briefly return to the map on manual approval.
                    browser.find_element('id', 'accept').click()
                    WebDriverWait(browser, 5).until(lambda d: d.execute_script('return window.counts.contact === 1'))
                    assert browser.execute_script('return window.counts.pay === 1 && window.counts.food === 1')
                elif scenario == 'emptyContact':
                    assert counts.get('food') == 1 and not counts.get('contact'), counts
                else:
                    assert counts.get('contact') == 1 and not run.get('handoffReady'), (counts,run)
                print(f'PASS {scenario}: {counts}', flush=True)
                browser.switch_to.window(panel)
                if scenario == 'success':
                    duration = browser.execute_async_script('''
                        const done=arguments[arguments.length-1], id=arguments[0];
                        chrome.runtime.sendMessage({type:'PANEL_GET_STATE',tabId:id,includeTimings:true}).then(r=>{
                            const run=r.activeRun, ev=r.store.timings.find(e=>e.runId===run.runId && e.stage==='payment_ready');
                            done(ev.timestampMs - run.startRequestedAtMs);
                        });
                    ''',tab_id)
                    extension_timings.append(duration)
                browser.execute_async_script("const done=arguments[arguments.length-1]; (async()=>{await chrome.runtime.sendMessage({type:'PANEL_RECORD_OUTCOME',tabId:arguments[0],outcome:'CONFIRMED'}); return chrome.runtime.sendMessage({type:'PANEL_RUN_CONTROL',tabId:arguments[0],command:'STOP'});})().then(done)",tab_id)
                browser.close()
                browser.switch_to.window(booking)
            describe('SPA Start to verified payment', extension_timings)
            describe('SPA including setup and Selenium checks', timings)
        finally:
            browser.quit()
            server.shutdown()
            server.server_close()

if __name__ == '__main__': main()
