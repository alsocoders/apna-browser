import puppeteer from 'puppeteer';

class ApnaBrowser {
  constructor() {
    this.browser = null;
    this.pages = []; // सभी tabs की array
    this.currentPageIndex = 0; // Current active tab का index
    this.autoDetectionEnabled = false; // Auto-detection on/off
    this.stealthEnabled = false; // Stealth mode on/off
    this.eventListeners = {}; // Event listeners को track करने के लिए
    this.consoleLogs = []; // Console logs को store करने के लिए
    this.dialogHandler = null; // Dialog handler function
    this.networkRequests = []; // Network requests को store करने के लिए
    this.blockedResourceTypes = []; // Block किए जाने वाले resource types
    this.downloadPath = null; // Download folder path
    this.currentFrame = null; // Current active iframe
    this.performanceMetrics = {}; // Performance metrics
  }

  // Current active page को get करना
  get page() {
    return this.pages[this.currentPageIndex] || null;
  }

  // ==================== BROWSER OPERATIONS ====================

  // Browser को launch करना
  async launchBrowser(options = {}) {
    try {
      // Stealth mode के options
      const stealthArgs = options.stealth ? [
        '--disable-blink-features=AutomationControlled',
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--no-first-run',
        '--no-zygote',
        '--disable-gpu',
      ] : [];

      const launchOptions = {
        headless: false, // Browser visible रहेगा
        defaultViewport: options.stealth ? null : { width: 1280, height: 720 },
        ignoreHTTPSErrors: options.ignoreSSLErrors !== false, // Default: true (SSL errors ignore)
        args: [
          '--start-maximized',
          ...stealthArgs,
          ...(options.args || [])
        ],
        ...(options.stealth && { ignoreDefaultArgs: ['--enable-automation'] }),
        ...options
      };

      // stealth, args, ignoreSSLErrors को options से remove करें
      delete launchOptions.stealth;
      delete launchOptions.ignoreSSLErrors;
      delete launchOptions.args;
      launchOptions.args = [
        '--start-maximized',
        ...stealthArgs,
        ...(options.args || [])
      ];

      // ignoreHTTPSErrors को properly set करें
      launchOptions.ignoreHTTPSErrors = options.ignoreSSLErrors !== false;

      this.browser = await puppeteer.launch(launchOptions);
      console.log('✅ Browser successfully launched!');

      // Stealth mode ko track करें
      this.stealthEnabled = options.stealth || false;

      if (this.stealthEnabled) {
        console.log('🥷 Stealth mode activated!');
      }

      // SSL errors handling status
      if (options.ignoreSSLErrors !== false) {
        console.log('🔓 SSL certificate errors will be ignored');
      }

      // Auto-detection enable करें
      if (options.autoDetect !== false) {
        await this.enableAutoDetection();
      }

      // Initial blank pages को track करें (but pages array में add नहीं करें)
      // ये reuse के लिए available रहेंगे

      return this.browser;
    } catch (error) {
      console.error('❌ Browser launch error:', error.message);
      throw error;
    }
  }

  // Browser को close करना
  async closeBrowser() {
    try {
      if (this.browser) {
        this.disableAutoDetection();
        await this.browser.close();
        this.browser = null;
        this.pages = [];
        this.currentPageIndex = 0;
        console.log('✅ Browser closed');
      }
    } catch (error) {
      console.error('❌ Close browser error:', error.message);
      throw error;
    }
  }

  // ==================== AUTO-DETECTION SYSTEM ====================

  // Auto-detection को enable करना
  async enableAutoDetection() {
    if (!this.browser || this.autoDetectionEnabled) {
      return;
    }

    console.log('🔍 Auto-detection enabled - Tabs will be automatically tracked!');
    this.autoDetectionEnabled = true;

    // नए tab create होने पर
    this.eventListeners.targetcreated = async (target) => {
      if (target.type() === 'page') {
        const newPage = await target.page();
        if (newPage && !this.pages.includes(newPage)) {
          // about:blank tabs को ignore करें (ये reuse के लिए available रहेंगे)
          const pageUrl = newPage.url();
          if (pageUrl !== 'about:blank' && pageUrl !== '') {
            this.pages.push(newPage);
            console.log(`🆕 Auto-detected: New tab opened (Total tabs: ${this.pages.length})`);

            // URL load होने का wait करें
            try {
              await newPage.waitForNavigation({ timeout: 5000 }).catch(() => { });
              const url = newPage.url();
              console.log(`   URL: ${url}`);
            } catch (error) {
              // Ignore timeout
            }
          }
        }
      }
    };

    // Tab close होने पर
    this.eventListeners.targetdestroyed = (target) => {
      if (target.type() === 'page') {
        const url = target.url();
        // Page को pages array से remove करें
        this.pages = this.pages.filter(p => {
          try {
            return !p.isClosed();
          } catch (error) {
            return false;
          }
        });

        console.log(`🗑️ Auto-detected: Tab closed (Remaining tabs: ${this.pages.length})`);
        if (url) {
          console.log(`   Closed URL: ${url}`);
        }

        // Current index को adjust करें
        if (this.currentPageIndex >= this.pages.length && this.pages.length > 0) {
          this.currentPageIndex = this.pages.length - 1;
        }
      }
    };

    // Events को attach करें
    this.browser.on('targetcreated', this.eventListeners.targetcreated);
    this.browser.on('targetdestroyed', this.eventListeners.targetdestroyed);

    // Periodic sync को start करें (har 2 seconds में check करेगा)
    this.syncInterval = setInterval(() => {
      this.syncTabs();
    }, 2000);
  }

  // Auto-detection को disable करना
  disableAutoDetection() {
    if (!this.autoDetectionEnabled) {
      return;
    }

    console.log('🔍 Auto-detection disabled');
    this.autoDetectionEnabled = false;

    // Event listeners को remove करें
    if (this.browser && this.eventListeners.targetcreated) {
      this.browser.off('targetcreated', this.eventListeners.targetcreated);
      this.browser.off('targetdestroyed', this.eventListeners.targetdestroyed);
    }

    // Sync interval को stop करें
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }

    this.eventListeners = {};
  }

  // Tabs को manually sync करना
  async syncTabs() {
    if (!this.browser) {
      return;
    }

    try {
      // Browser के सभी pages को get करें
      const browserPages = await this.browser.pages();

      // Closed pages को filter करें
      this.pages = this.pages.filter(p => {
        try {
          return !p.isClosed();
        } catch (error) {
          return false;
        }
      });

      // नए pages को add करें (about:blank pages को छोड़कर)
      let newPagesAdded = 0;
      for (const browserPage of browserPages) {
        if (!this.pages.includes(browserPage)) {
          const pageUrl = browserPage.url();
          // about:blank pages को ignore करें
          if (pageUrl !== 'about:blank' && pageUrl !== '') {
            this.pages.push(browserPage);
            newPagesAdded++;
          }
        }
      }

      // Current page को detect करें (focused page)
      for (let i = 0; i < this.pages.length; i++) {
        try {
          // Check if this page is currently visible/focused
          const isFocused = await this.pages[i].evaluate(() => {
            return document.visibilityState === 'visible';
          }).catch(() => false);

          if (isFocused && this.currentPageIndex !== i) {
            this.currentPageIndex = i;
            const title = await this.pages[i].title().catch(() => 'Unknown');
            console.log(`🔄 Auto-detected: Switched to Tab ${i + 1} - "${title}"`);
          }
        } catch (error) {
          // Page might be closed or inaccessible
        }
      }

      // Current index को validate करें
      if (this.currentPageIndex >= this.pages.length && this.pages.length > 0) {
        this.currentPageIndex = this.pages.length - 1;
      }

    } catch (error) {
      // Silently handle sync errors
    }
  }

  // Manual sync trigger (user ko manually call करने के लिए)
  async refreshTabs() {
    console.log('🔄 Manually refreshing tabs...');
    await this.syncTabs();
    const tabs = await this.getAllTabs();
    console.log(`✅ Tabs refreshed. Total: ${tabs.length}`);
    return tabs;
  }

  // ==================== TAB/PAGE MANAGEMENT ====================

  // नया tab खोलना
  async openNewTab(url = 'https://www.google.com', applyStealthFeatures = true) {
    try {
      if (!this.browser) {
        await this.launchBrowser();
      }

      let newPage;
      let isReused = false;

      // Check करें कि कोई existing empty tab है या नहीं (about:blank)
      const browserPages = await this.browser.pages();
      const existingBlankPage = browserPages.find(page => {
        const pageUrl = page.url();
        // Check करें कि यह page already tracked नहीं है
        return (pageUrl === 'about:blank' || pageUrl === '') && !this.pages.includes(page);
      });

      // अगर about:blank tab exist करता है तो उसे reuse करें
      if (existingBlankPage) {
        // Existing blank tab को reuse करें
        newPage = existingBlankPage;
        isReused = true;
        console.log('♻️  Reusing default blank tab');
      } else {
        // नया tab create करें
        newPage = await this.browser.newPage();
      }

      // Stealth features apply करें (if enabled)
      if (applyStealthFeatures && this.stealthEnabled) {
        await this.applyStealthFeatures(newPage);
      }

      // Console logs को capture करें
      this.setupConsoleCapture(newPage);

      // Dialog handler setup करें (if configured)
      if (this.dialogHandler) {
        newPage.on('dialog', this.dialogHandler);
      }

      // Page को pages array में add करें (if not already)
      if (!this.pages.includes(newPage)) {
        this.pages.push(newPage);
      }

      // Navigate करें
      await newPage.goto(url, { waitUntil: 'networkidle2' });

      // Current index को update करें
      const pageIndex = this.pages.indexOf(newPage);
      if (pageIndex !== -1) {
        this.currentPageIndex = pageIndex;
      }

      console.log(`✅ ${isReused ? 'Reused tab' : 'New tab opened'}: ${url} (Tab ${this.currentPageIndex + 1})`);
      return newPage;
    } catch (error) {
      console.error('❌ Open new tab error:', error.message);
      throw error;
    }
  }

  // पुराना openPage function (backward compatibility के लिए)
  async openPage(url = 'https://www.google.com') {
    return await this.openNewTab(url);
  }

  // किसी specific tab पर switch करना (index से)
  async switchToTab(index) {
    try {
      if (index < 0 || index >= this.pages.length) {
        throw new Error(`Invalid tab index! Available tabs: 0 to ${this.pages.length - 1}`);
      }
      this.currentPageIndex = index;
      await this.pages[index].bringToFront();
      console.log(`✅ Switched to Tab ${index + 1}`);
      return this.pages[index];
    } catch (error) {
      console.error('❌ Switch tab error:', error.message);
      throw error;
    }
  }

  // Next tab पर जाना
  async nextTab() {
    const nextIndex = (this.currentPageIndex + 1) % this.pages.length;
    return await this.switchToTab(nextIndex);
  }

  // Previous tab पर जाना
  async previousTab() {
    const prevIndex = (this.currentPageIndex - 1 + this.pages.length) % this.pages.length;
    return await this.switchToTab(prevIndex);
  }

  // सभी tabs की list लेना
  async getAllTabs() {
    const tabsInfo = [];
    for (let i = 0; i < this.pages.length; i++) {
      const page = this.pages[i];
      try {
        const title = await page.title();
        const url = page.url();
        tabsInfo.push({
          index: i,
          title,
          url,
          isCurrent: i === this.currentPageIndex
        });
      } catch (error) {
        tabsInfo.push({
          index: i,
          title: 'Closed/Error',
          url: 'N/A',
          isCurrent: i === this.currentPageIndex
        });
      }
    }
    console.log(`✅ Total tabs: ${tabsInfo.length}`);
    return tabsInfo;
  }

  // Current tab को close करना
  async closeCurrentTab() {
    try {
      if (this.pages.length === 0) {
        throw new Error('कोई tab open नहीं है!');
      }
      const closedIndex = this.currentPageIndex;
      await this.pages[this.currentPageIndex].close();

      // अगर auto-detection disabled है तो manually remove करें
      if (!this.autoDetectionEnabled) {
        this.pages.splice(this.currentPageIndex, 1);

        // अगर tabs बचे हैं तो previous tab पर switch करो
        if (this.pages.length > 0) {
          this.currentPageIndex = Math.max(0, this.currentPageIndex - 1);
          await this.pages[this.currentPageIndex].bringToFront();
        } else {
          this.currentPageIndex = 0;
        }
      }

      console.log(`✅ Tab ${closedIndex + 1} closed. Remaining tabs: ${this.pages.length}`);
    } catch (error) {
      console.error('❌ Close current tab error:', error.message);
      throw error;
    }
  }

  // Specific tab को close करना (index से)
  async closeTab(index) {
    try {
      if (index < 0 || index >= this.pages.length) {
        throw new Error(`Invalid tab index! Available tabs: 0 to ${this.pages.length - 1}`);
      }
      await this.pages[index].close();

      // अगर auto-detection disabled है तो manually remove करें
      if (!this.autoDetectionEnabled) {
        this.pages.splice(index, 1);

        // Current index को adjust करना
        if (this.currentPageIndex >= index && this.currentPageIndex > 0) {
          this.currentPageIndex--;
        }
        if (this.pages.length > 0 && this.currentPageIndex < this.pages.length) {
          await this.pages[this.currentPageIndex].bringToFront();
        }
      }

      console.log(`✅ Tab ${index + 1} closed. Remaining tabs: ${this.pages.length}`);
    } catch (error) {
      console.error('❌ Close tab error:', error.message);
      throw error;
    }
  }

  // सभी tabs को close करना (browser को नहीं)
  async closeAllTabs() {
    try {
      for (let page of this.pages) {
        await page.close();
      }
      this.pages = [];
      this.currentPageIndex = 0;
      console.log('✅ All tabs closed');
    } catch (error) {
      console.error('❌ Close all tabs error:', error.message);
      throw error;
    }
  }

  // Duplicate current tab
  async duplicateCurrentTab() {
    try {
      if (!this.page) {
        throw new Error('कोई active tab नहीं है!');
      }
      const currentUrl = this.page.url();
      return await this.openNewTab(currentUrl);
    } catch (error) {
      console.error('❌ Duplicate tab error:', error.message);
      throw error;
    }
  }

  // ==================== NAVIGATION ====================

  // किसी URL पर navigate करना
  async navigateTo(url) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है! पहले openNewTab() call करें।');
      }
      await this.page.goto(url, { waitUntil: 'networkidle2' });
      console.log(`✅ Navigated to: ${url}`);
    } catch (error) {
      console.error('❌ Navigation error:', error.message);
      throw error;
    }
  }

  // Page को reload करना
  async reload() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.reload({ waitUntil: 'networkidle2' });
      console.log('✅ Page reloaded');
    } catch (error) {
      console.error('❌ Reload error:', error.message);
      throw error;
    }
  }

  // Back button (history back)
  async goBack() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.goBack({ waitUntil: 'networkidle2' });
      console.log('✅ Navigated back');
    } catch (error) {
      console.error('❌ Go back error:', error.message);
      throw error;
    }
  }

  // Forward button (history forward)
  async goForward() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.goForward({ waitUntil: 'networkidle2' });
      console.log('✅ Navigated forward');
    } catch (error) {
      console.error('❌ Go forward error:', error.message);
      throw error;
    }
  }

  // ==================== TEXT SELECTION ====================

  // Text select करना (CSS selector से)
  async selectText(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.evaluate((sel) => {
        const element = document.querySelector(sel);
        if (element) {
          const range = document.createRange();
          range.selectNodeContents(element);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }, selector);
      console.log(`✅ Text selected: ${selector}`);
    } catch (error) {
      console.error('❌ Select error:', error.message);
      throw error;
    }
  }

  // सभी text को select करना
  async selectAll() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.keyboard.down('Control');
      await this.page.keyboard.press('KeyA');
      await this.page.keyboard.up('Control');
      console.log('✅ All text selected (Ctrl+A)');
    } catch (error) {
      console.error('❌ Select all error:', error.message);
      throw error;
    }
  }

  // ==================== CLIPBOARD OPERATIONS ====================

  // Text copy करना
  async copy() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.keyboard.down('Control');
      await this.page.keyboard.press('KeyC');
      await this.page.keyboard.up('Control');
      console.log('✅ Text copied (Ctrl+C)');
    } catch (error) {
      console.error('❌ Copy error:', error.message);
      throw error;
    }
  }

  // Selected text को copy करके return करना
  async copySelectedText() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const selectedText = await this.page.evaluate(() => {
        return window.getSelection().toString();
      });
      await this.copy();
      console.log(`✅ Copied text: "${selectedText.substring(0, 50)}..."`);
      return selectedText;
    } catch (error) {
      console.error('❌ Copy selected text error:', error.message);
      throw error;
    }
  }

  // Text cut करना (copy + delete)
  async cut() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.keyboard.down('Control');
      await this.page.keyboard.press('KeyX');
      await this.page.keyboard.up('Control');
      console.log('✅ Text cut (Ctrl+X)');
    } catch (error) {
      console.error('❌ Cut error:', error.message);
      throw error;
    }
  }

  // Text paste करना
  async paste() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.keyboard.down('Control');
      await this.page.keyboard.press('KeyV');
      await this.page.keyboard.up('Control');
      console.log('✅ Text pasted (Ctrl+V)');
    } catch (error) {
      console.error('❌ Paste error:', error.message);
      throw error;
    }
  }

  // किसी input field में text paste करना
  async pasteIntoField(selector, text) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.click(selector);
      await this.page.evaluate((sel, txt) => {
        document.querySelector(sel).value = txt;
      }, selector, text);
      console.log(`✅ Text pasted into field: ${selector}`);
    } catch (error) {
      console.error('❌ Paste into field error:', error.message);
      throw error;
    }
  }

  // ==================== INPUT OPERATIONS ====================

  // Text type करना
  async typeText(selector, text, options = {}) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.click(selector);
      await this.page.type(selector, text, { delay: 50, ...options });
      console.log(`✅ Text typed: "${text}" in ${selector}`);
    } catch (error) {
      console.error('❌ Type error:', error.message);
      throw error;
    }
  }

  // Element पर click करना
  async click(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.click(selector);
      console.log(`✅ Clicked on: ${selector}`);
    } catch (error) {
      console.error('❌ Click error:', error.message);
      throw error;
    }
  }

  // Double click करना
  async doubleClick(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.click(selector, { clickCount: 2 });
      console.log(`✅ Double clicked on: ${selector}`);
    } catch (error) {
      console.error('❌ Double click error:', error.message);
      throw error;
    }
  }

  // Right click करना
  async rightClick(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.click(selector, { button: 'right' });
      console.log(`✅ Right clicked on: ${selector}`);
    } catch (error) {
      console.error('❌ Right click error:', error.message);
      throw error;
    }
  }

  // Element का text get करना
  async getText(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      const text = await this.page.$eval(selector, el => el.textContent);
      console.log(`✅ Text retrieved from ${selector}: "${text.substring(0, 50)}..."`);
      return text;
    } catch (error) {
      console.error('❌ Get text error:', error.message);
      throw error;
    }
  }

  // ==================== SCREENSHOT & INFO ====================

  // Screenshot लेना
  async takeScreenshot(path = 'screenshot.png', options = {}) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.screenshot({ path, fullPage: true, ...options });
      console.log(`✅ Screenshot saved: ${path}`);
      return path;
    } catch (error) {
      console.error('❌ Screenshot error:', error.message);
      throw error;
    }
  }

  // PDF generate करना
  async generatePDF(path = 'page.pdf', options = {}) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.pdf({ path, format: 'A4', ...options });
      console.log(`✅ PDF generated: ${path}`);
      return path;
    } catch (error) {
      console.error('❌ PDF generation error:', error.message);
      throw error;
    }
  }

  // Page का title get करना
  async getTitle() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const title = await this.page.title();
      console.log(`✅ Page title: ${title}`);
      return title;
    } catch (error) {
      console.error('❌ Get title error:', error.message);
      throw error;
    }
  }

  // Page का URL get करना
  async getURL() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const url = this.page.url();
      console.log(`✅ Current URL: ${url}`);
      return url;
    } catch (error) {
      console.error('❌ Get URL error:', error.message);
      throw error;
    }
  }

  // ==================== COOKIES & STORAGE ====================

  // Cookies get करना
  async getCookies() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const cookies = await this.page.cookies();
      console.log(`✅ Retrieved ${cookies.length} cookies`);
      return cookies;
    } catch (error) {
      console.error('❌ Get cookies error:', error.message);
      throw error;
    }
  }

  // Cookie set करना
  async setCookie(cookie) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.setCookie(cookie);
      console.log(`✅ Cookie set: ${cookie.name}`);
    } catch (error) {
      console.error('❌ Set cookie error:', error.message);
      throw error;
    }
  }

  // सभी cookies clear करना
  async clearCookies() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const cookies = await this.page.cookies();
      await this.page.deleteCookie(...cookies);
      console.log('✅ All cookies cleared');
    } catch (error) {
      console.error('❌ Clear cookies error:', error.message);
      throw error;
    }
  }

  // LocalStorage get करना
  async getLocalStorage() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const localStorage = await this.page.evaluate(() => {
        return JSON.stringify(window.localStorage);
      });
      console.log('✅ LocalStorage retrieved');
      return JSON.parse(localStorage);
    } catch (error) {
      console.error('❌ Get localStorage error:', error.message);
      throw error;
    }
  }

  // LocalStorage clear करना
  async clearLocalStorage() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.evaluate(() => {
        window.localStorage.clear();
      });
      console.log('✅ LocalStorage cleared');
    } catch (error) {
      console.error('❌ Clear localStorage error:', error.message);
      throw error;
    }
  }

  // ==================== WAIT UTILITIES ====================

  // Wait करना (milliseconds में)
  async wait(milliseconds) {
    await new Promise(resolve => setTimeout(resolve, milliseconds));
    console.log(`✅ Waited for ${milliseconds}ms`);
  }

  // Selector का wait करना
  async waitForSelector(selector, timeout = 30000) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector, { timeout });
      console.log(`✅ Element found: ${selector}`);
    } catch (error) {
      console.error('❌ Wait for selector error:', error.message);
      throw error;
    }
  }

  // Navigation wait करना
  async waitForNavigation(options = {}) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForNavigation({ waitUntil: 'networkidle2', ...options });
      console.log('✅ Navigation completed');
    } catch (error) {
      console.error('❌ Wait for navigation error:', error.message);
      throw error;
    }
  }

  // ==================== ADVANCED FEATURES ====================

  // JavaScript code execute करना
  async evaluate(code) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const result = await this.page.evaluate(code);
      console.log('✅ JavaScript executed');
      return result;
    } catch (error) {
      console.error('❌ Evaluate error:', error.message);
      throw error;
    }
  }

  // Scroll करना
  async scrollTo(x = 0, y = 0) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.evaluate((xPos, yPos) => {
        window.scrollTo(xPos, yPos);
      }, x, y);
      console.log(`✅ Scrolled to: (${x}, ${y})`);
    } catch (error) {
      console.error('❌ Scroll error:', error.message);
      throw error;
    }
  }

  // Page के bottom तक scroll करना
  async scrollToBottom() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
      });
      console.log('✅ Scrolled to bottom');
    } catch (error) {
      console.error('❌ Scroll to bottom error:', error.message);
      throw error;
    }
  }

  // किसी element तक scroll करना
  async scrollToElement(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.waitForSelector(selector);
      await this.page.evaluate((sel) => {
        document.querySelector(sel).scrollIntoView();
      }, selector);
      console.log(`✅ Scrolled to element: ${selector}`);
    } catch (error) {
      console.error('❌ Scroll to element error:', error.message);
      throw error;
    }
  }

  // Page dimensions get करना
  async getPageDimensions() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const dimensions = await this.page.evaluate(() => {
        return {
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight
        };
      });
      console.log('✅ Page dimensions retrieved');
      return dimensions;
    } catch (error) {
      console.error('❌ Get dimensions error:', error.message);
      throw error;
    }
  }

  // Element की visibility check करना
  async isElementVisible(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      const isVisible = await this.page.evaluate((sel) => {
        const element = document.querySelector(sel);
        if (!element) return false;
        const style = window.getComputedStyle(element);
        return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
      }, selector);
      console.log(`✅ Element ${selector} visibility: ${isVisible}`);
      return isVisible;
    } catch (error) {
      console.error('❌ Check visibility error:', error.message);
      throw error;
    }
  }

  // Viewport size change करना
  async setViewport(width, height) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.setViewport({ width, height });
      console.log(`✅ Viewport set to: ${width}x${height}`);
    } catch (error) {
      console.error('❌ Set viewport error:', error.message);
      throw error;
    }
  }

  // User agent change करना
  async setUserAgent(userAgent) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }
      await this.page.setUserAgent(userAgent);
      console.log('✅ User agent changed');
    } catch (error) {
      console.error('❌ Set user agent error:', error.message);
      throw error;
    }
  }

  // ==================== DIALOG HANDLING ====================

  // Alert को handle करना (OK button press)
  async handleAlert(autoAccept = true) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      this.page.once('dialog', async dialog => {
        console.log(`🔔 Alert detected: "${dialog.message()}"`);
        if (autoAccept) {
          await dialog.accept();
          console.log('✅ Alert accepted (OK pressed)');
        } else {
          await dialog.dismiss();
          console.log('✅ Alert dismissed');
        }
      });

      console.log('✅ Alert handler configured');
    } catch (error) {
      console.error('❌ Handle alert error:', error.message);
      throw error;
    }
  }

  // Confirm dialog को handle करना (Accept/Reject)
  async handleConfirm(accept = true) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      this.page.once('dialog', async dialog => {
        console.log(`❓ Confirm detected: "${dialog.message()}"`);
        if (accept) {
          await dialog.accept();
          console.log('✅ Confirm accepted (OK pressed)');
        } else {
          await dialog.dismiss();
          console.log('❌ Confirm rejected (Cancel pressed)');
        }
      });

      console.log(`✅ Confirm handler configured (will ${accept ? 'accept' : 'reject'})`);
    } catch (error) {
      console.error('❌ Handle confirm error:', error.message);
      throw error;
    }
  }

  // Prompt dialog को handle करना (text input के साथ)
  async handlePrompt(text = '', accept = true) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      this.page.once('dialog', async dialog => {
        console.log(`📝 Prompt detected: "${dialog.message()}"`);
        if (accept) {
          await dialog.accept(text);
          console.log(`✅ Prompt accepted with text: "${text}"`);
        } else {
          await dialog.dismiss();
          console.log('❌ Prompt cancelled');
        }
      });

      console.log('✅ Prompt handler configured');
    } catch (error) {
      console.error('❌ Handle prompt error:', error.message);
      throw error;
    }
  }

  // सभी dialogs को automatically handle करना
  enableAutoDialogHandler(options = {}) {
    const {
      alert: alertAction = 'accept',
      confirm: confirmAction = 'accept',
      prompt: promptAction = 'accept',
      promptText = ''
    } = options;

    this.dialogHandler = async (dialog) => {
      const type = dialog.type();
      const message = dialog.message();

      console.log(`🔔 Dialog detected [${type}]: "${message}"`);

      switch (type) {
        case 'alert':
          if (alertAction === 'accept') {
            await dialog.accept();
            console.log('✅ Alert auto-accepted');
          } else {
            await dialog.dismiss();
            console.log('❌ Alert auto-dismissed');
          }
          break;

        case 'confirm':
          if (confirmAction === 'accept') {
            await dialog.accept();
            console.log('✅ Confirm auto-accepted');
          } else {
            await dialog.dismiss();
            console.log('❌ Confirm auto-rejected');
          }
          break;

        case 'prompt':
          if (promptAction === 'accept') {
            await dialog.accept(promptText);
            console.log(`✅ Prompt auto-accepted with: "${promptText}"`);
          } else {
            await dialog.dismiss();
            console.log('❌ Prompt auto-cancelled');
          }
          break;

        case 'beforeunload':
          await dialog.accept();
          console.log('✅ Beforeunload dialog accepted');
          break;
      }
    };

    // Existing pages पर apply करें
    for (const page of this.pages) {
      page.on('dialog', this.dialogHandler);
    }

    console.log('✅ Auto dialog handler enabled');
  }

  // Auto dialog handler को disable करना
  disableAutoDialogHandler() {
    if (this.dialogHandler) {
      for (const page of this.pages) {
        page.off('dialog', this.dialogHandler);
      }
      this.dialogHandler = null;
      console.log('✅ Auto dialog handler disabled');
    }
  }

  // ==================== CONSOLE LOGS ====================

  // Console logs को capture करने के लिए setup
  setupConsoleCapture(page) {
    page.on('console', msg => {
      const logEntry = {
        type: msg.type(),
        text: msg.text(),
        timestamp: new Date().toISOString(),
        location: msg.location()
      };
      this.consoleLogs.push(logEntry);
    });
  }

  // Console logs को get करना
  getConsoleLogs(options = {}) {
    const {
      type = null,  // 'log', 'error', 'warn', 'info', 'debug'
      limit = null,
      latest = true
    } = options;

    let logs = [...this.consoleLogs];

    // Type filter
    if (type) {
      logs = logs.filter(log => log.type === type);
    }

    // Sort करें
    if (latest) {
      logs.reverse();
    }

    // Limit apply करें
    if (limit) {
      logs = logs.slice(0, limit);
    }

    console.log(`✅ Retrieved ${logs.length} console logs`);
    return logs;
  }

  // Console logs को clear करना
  clearConsoleLogs() {
    const count = this.consoleLogs.length;
    this.consoleLogs = [];
    console.log(`✅ Cleared ${count} console logs`);
  }

  // Console logs को print करना
  printConsoleLogs(options = {}) {
    const logs = this.getConsoleLogs(options);

    console.log('\n📋 Console Logs:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    logs.forEach((log, index) => {
      const icon = {
        'log': '📝',
        'error': '❌',
        'warn': '⚠️',
        'info': 'ℹ️',
        'debug': '🐛'
      }[log.type] || '📝';

      console.log(`${icon} [${log.type.toUpperCase()}] ${log.text}`);
      console.log(`   Time: ${log.timestamp}`);
      if (log.location && log.location.url) {
        console.log(`   Location: ${log.location.url}:${log.location.lineNumber}`);
      }
      console.log('');
    });

    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  }

  // Console errors को get करना
  getConsoleErrors() {
    return this.getConsoleLogs({ type: 'error' });
  }

  // Console warnings को get करना
  getConsoleWarnings() {
    return this.getConsoleLogs({ type: 'warn' });
  }

  // ==================== STEALTH MODE ====================

  // Stealth features को apply करना
  async applyStealthFeatures(page) {
    try {
      // 1. Webdriver property को hide करना
      await page.evaluateOnNewDocument(() => {
        // Webdriver को false set करना
        Object.defineProperty(navigator, 'webdriver', {
          get: () => false,
        });

        // Chrome object को add करना
        window.chrome = {
          runtime: {},
        };

        // Permissions को override करना
        const originalQuery = window.navigator.permissions.query;
        window.navigator.permissions.query = (parameters) => (
          parameters.name === 'notifications' ?
            Promise.resolve({ state: Notification.permission }) :
            originalQuery(parameters)
        );

        // Plugin array को modify करना
        Object.defineProperty(navigator, 'plugins', {
          get: () => [1, 2, 3, 4, 5],
        });

        // Languages को set करना
        Object.defineProperty(navigator, 'languages', {
          get: () => ['en-US', 'en'],
        });
      });

      // 2. Extra headers set करना
      await page.setExtraHTTPHeaders({
        'Accept-Language': 'en-US,en;q=0.9',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
        'Accept-Encoding': 'gzip, deflate, br',
        'Connection': 'keep-alive',
        'Upgrade-Insecure-Requests': '1',
      });

      console.log('✅ Stealth features applied to page');
    } catch (error) {
      console.error('❌ Error applying stealth features:', error.message);
    }
  }

  // ==================== NETWORK MONITORING & BLOCKING ====================

  // Network request monitoring को enable करना
  async enableNetworkMonitoring(page = null) {
    const targetPage = page || this.page;
    if (!targetPage) {
      throw new Error('कोई page open नहीं है!');
    }

    targetPage.on('request', request => {
      this.networkRequests.push({
        url: request.url(),
        method: request.method(),
        resourceType: request.resourceType(),
        timestamp: new Date().toISOString()
      });
    });

    console.log('✅ Network monitoring enabled');
  }

  // Request blocking enable करना
  async enableRequestBlocking(resourceTypes = ['image', 'stylesheet', 'font']) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      this.blockedResourceTypes = resourceTypes;

      await this.page.setRequestInterception(true);

      this.page.on('request', request => {
        if (this.blockedResourceTypes.includes(request.resourceType())) {
          request.abort();
        } else {
          request.continue();
        }
      });

      console.log(`✅ Request blocking enabled for: ${resourceTypes.join(', ')}`);
    } catch (error) {
      console.error('❌ Enable request blocking error:', error.message);
      throw error;
    }
  }

  // Network requests get करना
  getNetworkRequests(options = {}) {
    const { type = null, limit = null } = options;
    let requests = [...this.networkRequests];

    if (type) {
      requests = requests.filter(req => req.resourceType === type);
    }

    if (limit) {
      requests = requests.slice(-limit);
    }

    console.log(`✅ Retrieved ${requests.length} network requests`);
    return requests;
  }

  // Network requests clear करना
  clearNetworkRequests() {
    const count = this.networkRequests.length;
    this.networkRequests = [];
    console.log(`✅ Cleared ${count} network requests`);
  }

  // ==================== FILE DOWNLOAD HANDLING ====================

  // Downloads enable करना
  async enableDownloads(downloadPath = './downloads') {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      this.downloadPath = downloadPath;

      const client = await this.page.target().createCDPSession();
      await client.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: downloadPath
      });

      console.log(`✅ Downloads enabled. Path: ${downloadPath}`);
    } catch (error) {
      console.error('❌ Enable downloads error:', error.message);
      throw error;
    }
  }

  // Download complete होने का wait करना
  async waitForDownload(timeout = 30000) {
    console.log('⏳ Waiting for download to complete...');
    await this.wait(timeout);
    console.log('✅ Download should be complete');
  }

  // ==================== DRAG & DROP ====================

  // Drag and drop करना
  async dragAndDrop(sourceSelector, targetSelector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(sourceSelector);
      await this.page.waitForSelector(targetSelector);

      const sourceElement = await this.page.$(sourceSelector);
      const targetElement = await this.page.$(targetSelector);

      const sourceBoundingBox = await sourceElement.boundingBox();
      const targetBoundingBox = await targetElement.boundingBox();

      await this.page.mouse.move(
        sourceBoundingBox.x + sourceBoundingBox.width / 2,
        sourceBoundingBox.y + sourceBoundingBox.height / 2
      );
      await this.page.mouse.down();

      await this.page.mouse.move(
        targetBoundingBox.x + targetBoundingBox.width / 2,
        targetBoundingBox.y + targetBoundingBox.height / 2
      );
      await this.page.mouse.up();

      console.log(`✅ Dragged ${sourceSelector} to ${targetSelector}`);
    } catch (error) {
      console.error('❌ Drag and drop error:', error.message);
      throw error;
    }
  }

  // ==================== IFRAME HANDLING ====================

  // iFrame में switch करना
  async switchToFrame(frameSelector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(frameSelector);
      const frameHandle = await this.page.$(frameSelector);
      this.currentFrame = await frameHandle.contentFrame();

      console.log(`✅ Switched to iframe: ${frameSelector}`);
      return this.currentFrame;
    } catch (error) {
      console.error('❌ Switch to frame error:', error.message);
      throw error;
    }
  }

  // Main frame में वापस आना
  async switchToMainFrame() {
    try {
      this.currentFrame = null;
      console.log('✅ Switched back to main frame');
    } catch (error) {
      console.error('❌ Switch to main frame error:', error.message);
      throw error;
    }
  }

  // iFrame के अंदर element पर click करना
  async clickInFrame(frameSelector, elementSelector) {
    try {
      await this.switchToFrame(frameSelector);
      await this.currentFrame.waitForSelector(elementSelector);
      await this.currentFrame.click(elementSelector);
      console.log(`✅ Clicked ${elementSelector} inside iframe`);
      await this.switchToMainFrame();
    } catch (error) {
      console.error('❌ Click in frame error:', error.message);
      throw error;
    }
  }

  // ==================== MOUSE HOVER ====================

  // Element पर hover करना
  async hover(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);
      await this.page.hover(selector);
      console.log(`✅ Hovered over: ${selector}`);
    } catch (error) {
      console.error('❌ Hover error:', error.message);
      throw error;
    }
  }

  // Hover करके submenu open करना
  async hoverAndClick(hoverSelector, clickSelector) {
    try {
      await this.hover(hoverSelector);
      await this.wait(500); // Wait for menu to appear
      await this.click(clickSelector);
      console.log(`✅ Hovered ${hoverSelector} and clicked ${clickSelector}`);
    } catch (error) {
      console.error('❌ Hover and click error:', error.message);
      throw error;
    }
  }

  // ==================== PERFORMANCE METRICS ====================

  // Performance metrics get करना
  async getPerformanceMetrics() {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      const metrics = await this.page.evaluate(() => {
        const perfData = window.performance.timing;
        const navigation = window.performance.navigation;

        return {
          // Load times
          domContentLoaded: perfData.domContentLoadedEventEnd - perfData.navigationStart,
          pageLoadTime: perfData.loadEventEnd - perfData.navigationStart,
          responseTime: perfData.responseEnd - perfData.requestStart,
          domInteractive: perfData.domInteractive - perfData.navigationStart,

          // Navigation info
          navigationType: navigation.type, // 0=navigate, 1=reload, 2=back/forward
          redirectCount: navigation.redirectCount,

          // Resource timing
          dns: perfData.domainLookupEnd - perfData.domainLookupStart,
          tcp: perfData.connectEnd - perfData.connectStart,
          request: perfData.responseStart - perfData.requestStart,
          response: perfData.responseEnd - perfData.responseStart,
        };
      });

      this.performanceMetrics = metrics;
      console.log('✅ Performance metrics retrieved');
      return metrics;
    } catch (error) {
      console.error('❌ Get performance metrics error:', error.message);
      throw error;
    }
  }

  // Performance metrics print करना
  printPerformanceMetrics() {
    const metrics = this.performanceMetrics;

    console.log('\n📊 Performance Metrics:');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    console.log(`⏱️  Page Load Time: ${metrics.pageLoadTime}ms`);
    console.log(`⏱️  DOM Content Loaded: ${metrics.domContentLoaded}ms`);
    console.log(`⏱️  DOM Interactive: ${metrics.domInteractive}ms`);
    console.log(`⏱️  Response Time: ${metrics.responseTime}ms`);
    console.log(`🌐 DNS Lookup: ${metrics.dns}ms`);
    console.log(`🔌 TCP Connection: ${metrics.tcp}ms`);
    console.log(`📨 Request Time: ${metrics.request}ms`);
    console.log(`📥 Response Time: ${metrics.response}ms`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  }

  // ==================== GEOLOCATION ====================

  // Geolocation set करना
  async setGeolocation(latitude, longitude, accuracy = 100) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.setGeolocation({ latitude, longitude, accuracy });
      console.log(`✅ Geolocation set to: ${latitude}, ${longitude}`);
    } catch (error) {
      console.error('❌ Set geolocation error:', error.message);
      throw error;
    }
  }

  // Geolocation permission grant करना
  async grantGeolocationPermission() {
    try {
      if (!this.browser || !this.page) {
        throw new Error('Browser या page open नहीं है!');
      }

      const context = this.browser.defaultBrowserContext();
      await context.overridePermissions(this.page.url(), ['geolocation']);
      console.log('✅ Geolocation permission granted');
    } catch (error) {
      console.error('❌ Grant geolocation permission error:', error.message);
      throw error;
    }
  }

  // ==================== MOBILE EMULATION ====================

  // Mobile device emulate करना
  async emulateMobile(deviceName = 'iPhone 13 Pro') {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      const devices = puppeteer.KnownDevices;
      const device = devices[deviceName];

      if (!device) {
        console.log('⚠️  Device not found. Available devices:');
        console.log(Object.keys(devices).slice(0, 10).join(', '), '...');
        throw new Error(`Device "${deviceName}" not found`);
      }

      await this.page.emulate(device);
      console.log(`✅ Emulating: ${deviceName}`);
    } catch (error) {
      console.error('❌ Emulate mobile error:', error.message);
      throw error;
    }
  }

  // Available devices की list
  getAvailableDevices() {
    const devices = Object.keys(puppeteer.KnownDevices);
    console.log(`✅ Available devices: ${devices.length}`);
    return devices;
  }

  // ==================== KEYBOARD SHORTCUTS ====================

  // Key press करना
  async pressKey(key) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.keyboard.press(key);
      console.log(`✅ Pressed key: ${key}`);
    } catch (error) {
      console.error('❌ Press key error:', error.message);
      throw error;
    }
  }

  // Multiple keys को hold करके press करना
  async pressKeyCombination(keys) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      // सभी keys को down करें
      for (const key of keys.slice(0, -1)) {
        await this.page.keyboard.down(key);
      }

      // Last key को press करें
      await this.page.keyboard.press(keys[keys.length - 1]);

      // सभी keys को up करें
      for (const key of keys.slice(0, -1).reverse()) {
        await this.page.keyboard.up(key);
      }

      console.log(`✅ Pressed combination: ${keys.join('+')}`);
    } catch (error) {
      console.error('❌ Press key combination error:', error.message);
      throw error;
    }
  }

  // Common shortcuts
  async ctrlS() { await this.pressKeyCombination(['Control', 'KeyS']); }
  async ctrlF() { await this.pressKeyCombination(['Control', 'KeyF']); }
  async ctrlW() { await this.pressKeyCombination(['Control', 'KeyW']); }
  async ctrlT() { await this.pressKeyCombination(['Control', 'KeyT']); }
  async ctrlShiftT() { await this.pressKeyCombination(['Control', 'Shift', 'KeyT']); }
  async escape() { await this.pressKey('Escape'); }
  async enter() { await this.pressKey('Enter'); }
  async tab() { await this.pressKey('Tab'); }

  // ==================== ADDITIONAL UTILITIES ====================

  // Page को incognito mode में open करना
  async openIncognitoTab(url = 'https://www.google.com') {
    try {
      if (!this.browser) {
        await this.launchBrowser();
      }

      const context = await this.browser.createIncognitoBrowserContext();
      const page = await context.newPage();

      // Stealth features apply करें
      if (this.stealthEnabled) {
        await this.applyStealthFeatures(page);
      }

      // Console capture setup करें
      this.setupConsoleCapture(page);

      await page.goto(url, { waitUntil: 'networkidle2' });

      console.log(`✅ Incognito tab opened: ${url}`);
      return { page, context };
    } catch (error) {
      console.error('❌ Open incognito tab error:', error.message);
      throw error;
    }
  }

  // Element का attribute get करना
  async getAttribute(selector, attribute) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);
      const value = await this.page.$eval(selector, (el, attr) => el.getAttribute(attr), attribute);
      console.log(`✅ Attribute ${attribute}: ${value}`);
      return value;
    } catch (error) {
      console.error('❌ Get attribute error:', error.message);
      throw error;
    }
  }

  // Element exist करता है या नहीं check करना
  async elementExists(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      const element = await this.page.$(selector);
      const exists = element !== null;
      console.log(`✅ Element ${selector} exists: ${exists}`);
      return exists;
    } catch (error) {
      console.error('❌ Element exists error:', error.message);
      throw error;
    }
  }

  // Multiple elements count करना
  async countElements(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      const count = await this.page.$$eval(selector, elements => elements.length);
      console.log(`✅ Found ${count} elements matching ${selector}`);
      return count;
    } catch (error) {
      console.error('❌ Count elements error:', error.message);
      throw error;
    }
  }

  // All matching elements का text get करना
  async getAllText(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      const texts = await this.page.$$eval(selector, elements =>
        elements.map(el => el.textContent.trim())
      );
      console.log(`✅ Retrieved text from ${texts.length} elements`);
      return texts;
    } catch (error) {
      console.error('❌ Get all text error:', error.message);
      throw error;
    }
  }

  // Dropdown/Select option choose करना
  async selectOption(selector, value) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);
      await this.page.select(selector, value);
      console.log(`✅ Selected option: ${value} in ${selector}`);
    } catch (error) {
      console.error('❌ Select option error:', error.message);
      throw error;
    }
  }

  // Checkbox/Radio को check/uncheck करना
  async setCheckbox(selector, checked = true) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);

      const isChecked = await this.page.$eval(selector, el => el.checked);

      if (isChecked !== checked) {
        await this.page.click(selector);
        console.log(`✅ Checkbox ${selector}: ${checked ? 'checked' : 'unchecked'}`);
      } else {
        console.log(`✅ Checkbox ${selector} already ${checked ? 'checked' : 'unchecked'}`);
      }
    } catch (error) {
      console.error('❌ Set checkbox error:', error.message);
      throw error;
    }
  }

  // File upload करना
  async uploadFile(selector, filePath) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);
      const inputElement = await this.page.$(selector);
      await inputElement.uploadFile(filePath);
      console.log(`✅ File uploaded: ${filePath} to ${selector}`);
    } catch (error) {
      console.error('❌ Upload file error:', error.message);
      throw error;
    }
  }

  // Page को focus करना
  async focus(selector) {
    try {
      if (!this.page) {
        throw new Error('कोई page open नहीं है!');
      }

      await this.page.waitForSelector(selector);
      await this.page.focus(selector);
      console.log(`✅ Focused on: ${selector}`);
    } catch (error) {
      console.error('❌ Focus error:', error.message);
      throw error;
    }
  }
}

export default ApnaBrowser;
