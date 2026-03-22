/**
 * 商品详情页采集内容脚本 - 备份
 * 备份时间: 2026-03-14 17:13
 *
 * 通过 executeScript 的 files 参数注入到目标页面
 * 在目标页面上下文中执行采集
 *
 * 当前状态:
 * - ✅ 基本信息采集（SKU、标题、价格、店铺）
 * - ✅ 主图采集
 * - ✅ 详情图采集（通过滚动加载）
 * - ✅ 商品属性采集
 * - ⚠️ 售后保障采集（部分有效，需要优化）
 * - ⚠️ 评论采集（API方式+CORS问题待解决）
 *
 * 已知问题:
 * 1. 售后保障容器选择器可能因商品不同而变化
 * 2. 评论API可能被CORS阻止
 * 3. 部分商品店铺名称仍为空
 */

(async function() {
  'use strict';
  console.log('========== [目标页面] 开始采集商品详情 ==========');

  // 等待函数
  const waitFor = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  // 辅助函数：查找包含特定文本的元素
  function findElementWithText(tagName, text) {
    const elements = document.querySelectorAll(tagName);
    for (const el of elements) {
      if (el.textContent.includes(text)) {
        return el;
      }
    }
    return null;
  }

  // 滚动到售后保障位置，加载详情图
  async function scrollToLoadImages() {
    console.log('[目标页面] 开始滚动加载详情图...');

    // 先尝试点击"商品详情"等标签
    // 使用辅助函数查找包含"详情"的标签
    let detailTab = findElementWithText('li', '详情') ||
                   findElementWithText('a', '详情') ||
                   document.querySelector('li[data-tab="detail"]') ||
                   document.querySelector('a[href*="#detail"]') ||
                   document.querySelector('.detail-tab') ||
                   document.querySelector('[data-anchor*="detail"]');

    if (detailTab) {
      console.log('[目标页面] 找到详情标签，点击');
      detailTab.click();
      await waitFor(1000);
    }

    const afterSalesElement = document.querySelector('#afterSales-new, #afterSales, [class*="after"]');
    if (afterSalesElement) {
      afterSalesElement.scrollIntoView({ behavior: 'smooth', block: 'end' });
      console.log('[目标页面] 滚动到售后保障区域');
    }

    await waitFor(3000);

    // 额外滚动几次确保所有图片加载
    for (let i = 0; i < 5; i++) {
      window.scrollBy(0, 500);
      await waitFor(1000);
    }

    // 滚回顶部
    window.scrollTo({ top: 0, behavior: 'smooth' });
    await waitFor(2000);
    console.log('[目标页面] 滚动加载完成');
  }

  // 转换图片URL为大图
  function convertToLargeImg(url) {
    if (!url) return '';
    // 先去除首尾空格
    url = url.trim();
    // 处理协议相对路径 // 开头
    if (url.startsWith('//')) url = 'https:' + url;
    // 确保有协议
    if (!url.startsWith('http')) url = 'https://' + url;
    return url
      .replace(/s\d+x\d+/g, 's800x800')
      .replace(/\/n\d+\//g, '/n1/')
      .replace(/\/jfs\/t\d+\//g, '/jfs/t1/');
  }

  // 获取商品基本信息
  function getBasicInfo() {
    // 从URL获取SKU ID
    const skuIdMatch = window.location.pathname.match(/\/(\d+)\.html/);
    const skuId = skuIdMatch ? skuIdMatch[1] : '';

    // 获取标题 - 使用更精确的选择器，避免选中错误元素
    let title = '';
    // 商品标题选择器 - 按优先级排序
    const titleSelectors = [
      '.sku-name', // 旧版
      'h1', // 可能是通用h1
      '.itemInfo-wrap .name', // 旧版
      '.product-intro .sku-name', // 新版可能的位置
      '[data-sku]', // 带SKU属性的元素
      '.shop-name + .sku-name', // 店名后面的标题
      '#detail .sku-name', // 详情区域的标题
      '.brand-name-1', // 品牌名称
      '.product-intro h1' // 商品区域h1
    ];

    for (const selector of titleSelectors) {
      const el = document.querySelector(selector);
      if (el) {
        let text = el.textContent.trim();
        // 移除子元素中的重复文本（如品牌名等）
        const childTexts = [];
        el.querySelectorAll('*').forEach(child => {
          const childText = child.textContent.trim();
          if (childText && childText.length < 50) {
            childTexts.push(childText);
          }
        });
        // 过滤掉子元素文本
        childTexts.forEach(childText => {
          text = text.replace(childText, '').trim();
        });

        // 过滤掉明显不是商品标题的文本
        // 商品标题通常比较长（大于10个字符），且不包含这些关键词
        if (text && text.length > 10 && text.length < 300 &&
            !text.includes('计算') && !text.includes('数量') &&
            !text.includes('单价') && !text.includes('金额') &&
            !text.includes('京东自营严选') && !text.includes('自营') &&
            !text.match(/^京东.*[选配特配]$/) && // 不是京东xxx选配/特配
            !text.match(/^[京东官方]*[自营旗舰店]*$/)) { // 不是纯"京东/自营/旗舰店"
          title = text;
          console.log('[目标页面] 从选择器', selector, '获取到标题:', title);
          break;
        }
      }
    }

    // 如果还是没找到，尝试从页面title获取（去掉后缀）
    if (!title || title.length < 10) {
      const pageTitle = document.title;
      console.log('[目标页面] 尝试从页面title获取:', pageTitle);
      if (pageTitle) {
        // 移除常见的后缀
        let cleanTitle = pageTitle
          .replace(/【.*?】/g, '') // 移除【】中的内容
          .replace(/\[.*?\]/g, '') // 移除[]中的内容
          .replace(/_.*$/, '') // 移除_后面的内容
          .replace(/-.*$/, '') // 移除-后面的内容
          .replace(/—.*$/, '') // 移除—后面的内容
          .replace(/京东.*$/, '') // 移除京东后面的内容
          .replace(/\s*京东网购.*$/, '') // 移除京东网购
          .replace(/\s*京东商城.*$/, '') // 移除京东商城
          .replace(/\s*京东JD.*$/, '') // 移除京东JD
          .replace(/价格.*$/, '') // 移除价格后面的内容
          .replace(/报价.*$/, '') // 移除报价后面的内容
          .trim();

        if (cleanTitle && cleanTitle.length > 10) {
          title = cleanTitle;
          console.log('[目标页面] 从页面title获取到标题:', title);
        }
      }
    }

    // 获取价格 - 尝试更多选择器
    let price = '';
    const priceSelectors = [
      '.price .p-price .price',
      '.price-now',
      '.p-price strong',
      '.p-price .price',
      '#pricePrice',
      '.price .price',
      'span[class*="price"]',
      'div[class*="price"]'
    ];

    for (const selector of priceSelectors) {
      const el = document.querySelector(selector);
      if (el) {
        const text = el.textContent.trim();
        // 匹配价格格式：¥123.45 或 123.45
        if (text && (/[\¥￥$]?\s*\d+\.?\d*/.test(text) || /^\d+\.?\d*$/.test(text))) {
          price = text.replace(/[^\d\.]/g, '');
          if (price) break;
        }
      }
    }

    // 获取原价
    let originalPrice = '';
    const originalPriceSelectors = [
      '.price .p-market .del',
      '.market-price',
      '.original-price',
      '.p-market .del'
    ];

    for (const selector of originalPriceSelectors) {
      const el = document.querySelector(selector);
      if (el) {
        const text = el.textContent.trim();
        if (text) {
          originalPrice = text.replace(/[^\d\.]/g, '');
          if (originalPrice) break;
        }
      }
    }
    if (!originalPrice && price) originalPrice = price;

    // 获取店铺名 - 尝试更多选择器
    let shop = '';
    const shopSelectors = [
      '.top-name a',
      'a[href*="mall.jd.com"]',
      'a[href*="shop.jd.com"]',
      'a[href*="jd.com"]',
      '.shop-name',
      '.vendor-name',
      '.seller-name',
      '.brand-name',
      '.name a',
      '[class*="shop"] a',
      '[class*="seller"] a',
      '.shop-svr a',
      '.seller-info a'
    ];

    for (const selector of shopSelectors) {
      const els = document.querySelectorAll(selector);
      for (const el of els) {
        let text = el.textContent.trim();
        const titleAttr = el.getAttribute('title');
        // 优先使用title属性
        shop = (titleAttr && titleAttr.length > 1) ? titleAttr : text;
        // 过滤掉无效店铺名
        if (shop && shop.length > 1 && shop.length < 100 &&
            !shop.includes('京东') && !shop.includes('JD') &&
            !shop.includes('自营') && !shop.includes('官方')) {
          console.log('[目标页面] 从选择器', selector, '获取到店铺:', shop);
          break;
        }
        shop = '';
      }
      if (shop) break;
    }

    console.log('[目标页面] 基本信息:', { skuId, title, price, shop });
    return {
      skuId,
      title,
      price,
      originalPrice,
      shop,
      url: window.location.href
    };
  }

  // 获取主图
  function getMainImages() {
    const images = new Set();
    const selectors = ['.image-carousel-track img', '.preview-list img', '.imgbox img'];

    for (const selector of selectors) {
      const els = document.querySelectorAll(selector);
      els.forEach(el => {
        const url = el.getAttribute('data-src') || el.getAttribute('src') || el.src;
        if (url && url.includes('360buyimg')) {
          images.add(convertToLargeImg(url));
        }
      });
    }
    const result = Array.from(images);
    console.log('[目标页面] 主图数量:', result.length);
    return result;
  }

  // 获取详情图片
  function getDetailImages() {
    const images = new Set();

    // 检查多个可能的容器 - 京东详情图容器可能变化
    const containers = [
      '#detail-main',           // 主详情容器
      '.detail-content',        // 详情内容
      '.ssd-module',           // SSD模块
      '#graphic-content',       // 图形内容
      '.detail-img-box',        // 图片盒子
      '#detaillayout',          // 详情布局
      '.ssd-content-wrap',      // SSD内容包裹
      'div[id*="detail"]',      // 任何带detail的div
      'div[class*="detail"]',   // 任何class带detail的div
      'div[class*="graphic"]'   // 任何class带graphic的div
    ];

    for (const container of containers) {
      const containerEl = document.querySelector(container);
      if (!containerEl) continue;

      console.log('[目标页面] 找到详情容器:', container);

      // 获取所有 img 元素
      const imgs = containerEl.querySelectorAll('img');
      imgs.forEach(img => {
        let url = img.getAttribute('data-src') || img.getAttribute('src') || img.src;
        if (url && url.includes('360buyimg')) {
          url = convertToLargeImg(url);
          if (url) images.add(url);
        }
      });

      // 检查背景图
      const bgElements = containerEl.querySelectorAll('*');
      bgElements.forEach(el => {
        const style = window.getComputedStyle(el);
        const bg = style.backgroundImage;
        if (bg && bg !== 'none') {
          const match = bg.match(/url\(['"]?([^'"]+)['"]?\)/);
          if (match && match[1] && match[1].includes('360buyimg')) {
            const url = convertToLargeImg(match[1]);
            if (url) images.add(url);
          }
        }
      });
    }

    // 如果还是没找到，尝试全局搜索（过滤掉主图区域的图片）
    if (images.size === 0) {
      console.log('[目标页面] 容器搜索失败，尝试全局搜索');
      const allImgs = document.querySelectorAll('img:not(.preview-list img):not(.image-carousel-track img)');
      allImgs.forEach(img => {
        let url = img.getAttribute('data-src') || img.getAttribute('src') || img.src;
        if (url && url.includes('360buyimg') && url.includes('jfs')) {
          // 详情图通常包含 jfs 且尺寸较大
          url = convertToLargeImg(url);
          if (url) images.add(url);
        }
      });
    }

    const result = Array.from(images);
    console.log('[目标页面] 详情图数量:', result.length);
    return result;
  }

  // 获取商品属性
  function getAttributes() {
    const attributes = {};

    const containers = ['#product-attribute', '.parameter2', '.Ptable-item', '[class*="attribute"]'];

    for (const container of containers) {
      const containerEl = document.querySelector(container);
      if (!containerEl) continue;

      // 尝试结构化数据
      const labels = containerEl.querySelectorAll('.label');
      const values = containerEl.querySelectorAll('.value, .parameter');

      if (labels.length > 0 && values.length > 0) {
        labels.forEach((label, i) => {
          const value = values[i];
          if (value) {
            const key = label.textContent.trim().replace(/：?$/, '');
            const val = value.textContent.trim();
            if (key && val) attributes[key] = val;
          }
        });
      } else {
        // 尝试文本解析
        const text = containerEl.textContent;
        const lines = text.split('\n');
        lines.forEach(line => {
          const match = line.match(/^(.+?)[:：](.+)$/);
          if (match) {
            const key = match[1].trim();
            const val = match[2].trim();
            if (key && val) attributes[key] = val;
          }
        });
      }
    }

    console.log('[目标页面] 属性数量:', Object.keys(attributes).length);
    return attributes;
  }

  // 获取售后保障
  function getAfterSales() {
    const afterSales = {};

    // 尝试多种容器选择器
    const containers = [
      '#afterSales-new',
      '#afterSales',
      '.after-sales',
      '[class*="after"]',
      '[id*="after"]',
      '.service-policy',
      '.promise-box',
      '.service-item-box',
      '.service-box',
      '.promise-area'
    ];

    let foundContainer = false;
    for (const containerSelector of containers) {
      const container = document.querySelector(containerSelector);
      if (!container) {
        console.log('[目标页面] 未找到容器:', containerSelector);
        continue;
      }

      console.log('[目标页面] 找到售后保障容器:', containerSelector);
      foundContainer = true;

      // 尝试找到所有带图标的服务项
      const serviceItems = container.querySelectorAll('.icon-box, .feature-item, .service-item, .policy-item, .promise-item, .item-box');
      console.log('[目标页面] 服务项数量:', serviceItems.length);

      serviceItems.forEach(item => {
        // 获取图标下面的文本描述
        const textEl = item.querySelector('.text, p, span, .desc, .service-desc');
        const text = textEl ? textEl.textContent.trim() : item.textContent.trim();

        // 过滤掉太长或太短的文本
        if (text && text.length > 2 && text.length < 60) {
          // 排除重复项
          if (!afterSales[text]) {
            afterSales[text] = '是';
            console.log('[目标页面] 售后保障项:', text);
          }
        }
      });

      // 尝试解析键值对结构
      const titles = container.querySelectorAll('.blockTitle, h3, .title, dt, .policy-title, .item-title');
      const contents = container.querySelectorAll('dd, .item, p, .policy-text, .item-content, .content');

      console.log('[目标页面] 标题数量:', titles.length, '内容数量:', contents.length);

      if (titles.length > 0 && contents.length > 0) {
        titles.forEach((title, i) => {
          const content = contents[i];
          if (content) {
            const key = title.textContent.trim().replace(/[:：]\s*$/, '');
            const val = content.textContent.trim();
            if (key && val && val !== '是' && val.length < 100) {
              afterSales[key] = val;
              console.log('[目标页面] 售后保障项(键值):', key, '=', val);
            }
          }
        });
      }

      // 如果还是没找到，尝试获取容器内的所有文本
      if (Object.keys(afterSales).length <= 1) {
        const rawText = container.innerText || container.textContent;
        // 按行分割并过滤
        const lines = rawText.split('\n')
          .map(l => l.trim())
          .filter(l => l && l.length > 2 && l.length < 60 && l !== '售后保障');

        console.log('[目标页面] 文本行数量:', lines.length);

        // 去重并添加
        lines.forEach(line => {
          if (!afterSales[line]) {
            afterSales[line] = '是';
          }
        });
      }

      if (Object.keys(afterSales).length > 0) {
        console.log('[目标页面] 售后保障数量:', Object.keys(afterSales).length);
        break;
      }
    }

    if (!foundContainer) {
      console.log('[目标页面] 未找到任何售后保障容器');
    }

    console.log('[目标页面] 最终售后保障:', Object.keys(afterSales).length);
    return afterSales;
  }

  // 获取主页评论（最多3条）
  async function getHomepageComments() {
    const comments = [];

    try {
      // 先尝试点击评论标签 - 使用辅助函数
      let commentTab = findElementWithText('li', '评论') ||
                      findElementWithText('li', '评价') ||
                      findElementWithText('li', '口碑') ||
                      findElementWithText('a', '评论') ||
                      findElementWithText('a', '评价') ||
                      document.querySelector('li[data-tab="comment"]') ||
                      document.querySelector('a[href*="#comment"]') ||
                      document.querySelector('a[href*="#reviews"]') ||
                      document.querySelector('.comment-tab') ||
                      document.querySelector('[data-anchor*="comment"]');

      if (commentTab) {
        console.log('[目标页面] 找到评论标签，点击:', commentTab.textContent.trim());
        commentTab.click();
        await waitFor(2500); // 等待评论加载
      } else {
        console.log('[目标页面] 未找到评论标签，尝试直接查找评论区域');
      }

      // 滚动到评论区域
      const commentAreaSelectors = [
        '#comment',
        '.comment-box',
        '.comment-area',
        '[id*="comment"]',
        '.comment-column'
      ];

      for (const selector of commentAreaSelectors) {
        const commentArea = document.querySelector(selector);
        if (commentArea) {
          console.log('[目标页面] 找到评论区域:', selector);
          commentArea.scrollIntoView({ behavior: 'smooth', block: 'center' });
          await waitFor(2000);
          break;
        }
      }

      // 京东评论的多种可能选择器
      const commentSelectors = [
        '#comment .comment-item', // 最常见
        '.comment-item', // 评论项
        '.item-comment', // 项目评论
        '.comment-list .comment-item', // 评论列表中的项
        '.gl-warp .gl-item', // 商品列表评论
        '[data-comment]', // 带data-comment属性
        '.comment-con', // 评论内容
        '.comment-column-item', // 新版评论项
        '.comment-item-wrap', // 评论包裹
        '.comment-item-content', // 评论项内容
        '.comment-column .comment-item', // 评论列的评论项
        '.commodity-item' // 商品评论项
      ];

      let commentContainer = null;
      for (const selector of commentSelectors) {
        const items = document.querySelectorAll(selector);
        console.log('[目标页面] 尝试选择器:', selector, '找到数量:', items.length);
        if (items && items.length > 0) {
          commentContainer = { items, selector };
          console.log('[目标页面] 找到评论容器:', selector, '数量:', items.length);
          break;
        }
      }

      if (!commentContainer) {
        console.log('[目标页面] 未找到评论容器，尝试查找评论数量信息');
        // 尝试查找评论数量信息
        const commentCountSelectors = [
          '.comment-count',
          '.comment-summary',
          '[data-count]',
          '.count-item',
          '.comment-num',
          '.evaluate-count'
        ];
        for (const selector of commentCountSelectors) {
          const commentCountEl = document.querySelector(selector);
          if (commentCountEl) {
            console.log('[目标页面] 找到评论数量元素:', selector, commentCountEl.textContent.trim());
          }
        }
        return comments;
      }

      // 最多获取3条评论
      const maxComments = 3;
      const items = commentContainer.items;

      for (let i = 0; i < Math.min(items.length, maxComments); i++) {
        const item = items[i];

        // 尝试多种选择器获取评论内容
        const nicknameEl = item.querySelector('.user-name, .nickname, .name, .author, .user, .buyer-info, .buyer-name');
        const contentEl = item.querySelector('.comment-content, .comment-text, .content, .comment-con, .p-name, .comment-message, .comment-body');
        const dateEl = item.querySelector('.time, .date, .comment-time, .pub-time, .creation-time, .create-time');
        const specEl = item.querySelector('.order-info, .spec, .sku, .product-color, .sku-line, .product-info');
        const starEl = item.querySelector('.star, .rating, .score, .star-level, .comment-star');
        const scoreEl = item.querySelector('.score-num, .score-value, [class*="score"]');

        // 获取评论图片
        const images = [];
        const imageSelectors = ['.comment-imgs img', '.comment-image img', '.img-list img', '.pic-list img', '.comment-pic img', '.comment-photo img'];
        for (const imgSelector of imageSelectors) {
          const imageEls = item.querySelectorAll(imgSelector);
          imageEls.forEach(imgEl => {
            const url = imgEl.getAttribute('data-src') || imgEl.src;
            if (url && url.includes('360buyimg')) {
              images.push(url);
            }
          });
          if (images.length > 0) break;
        }

        // 获取星级评分
        let starLevel = '';
        if (scoreEl) {
          starLevel = scoreEl.textContent.trim();
        } else if (starEl) {
          starLevel = starEl.textContent.trim();
        }

        const comment = {
          index: i + 1,
          nickname: nicknameEl ? nicknameEl.textContent.trim() : '',
          content: contentEl ? contentEl.textContent.trim() : '',
          date: dateEl ? dateEl.textContent.trim() : '',
          spec: specEl ? specEl.textContent.trim() : '',
          starLevel: starLevel,
          images,
          source: 'homepage'
        };

        console.log('[目标页面] 评论', i + 1, ':', comment.nickname, comment.content.substring(0, 30));

        // 只添加有内容的评论
        if (comment.content || comment.nickname) {
          comments.push(comment);
        }
      }
    } catch (error) {
      console.error('[目标页面] 获取主页评论失败:', error);
    }

    console.log('[目标页面] 最终评论数量:', comments.length);
    return comments;
  }

  // 主采集函数
  try {
    console.log('[目标页面] 1. 开始滚动加载详情图...');
    await scrollToLoadImages();

    console.log('[目标页面] 2. 获取商品基本信息...');
    const basicInfo = getBasicInfo();

    console.log('[目标页面] 3. 获取主图...');
    const mainImages = getMainImages();

    console.log('[目标页面] 4. 获取详情图...');
    const detailImages = getDetailImages();

    console.log('[目标页面] 5. 获取商品属性...');
    const attributes = getAttributes();

    console.log('[目标页面] 6. 获取售后保障...');
    const afterSales = getAfterSales();

    console.log('[目标页面] 7. 获取主页评论...');

    // 调试：输出页面上的所有可能包含评论的元素
    console.log('[目标页面-调试] 查找可能包含评论的元素...');
    const allCommentElements = document.querySelectorAll('[class*="comment"], [id*="comment"]');
    console.log('[目标页面-调试] 找到带comment的元素数量:', allCommentElements.length);
    allCommentElements.forEach((el, i) => {
      if (i < 5) { // 只输出前5个
        console.log('[目标页面-调试] 元素', i, ':', el.tagName, el.className || el.id);
      }
    });

    // 先尝试通过API获取评论（更可靠）
    let comments = [];
    try {
      const skuId = basicInfo.skuId;
      if (skuId) {
        console.log('[目标页面] 尝试通过API获取评论，SKU:', skuId);

        // 京东评论API
        const commentApiUrl = `https://club.jd.com/comment/productPageComments.action?productId=${skuId}&score=0&sortType=5&page=0&pageSize=3`;
        console.log('[目标页面] API URL:', commentApiUrl);

        const response = await fetch(commentApiUrl);
        console.log('[目标页面] API Response status:', response.status, 'ok:', response.ok);

        if (response.ok) {
          const data = await response.json();
          console.log('[目标页面] API评论响应成功，数据结构:', JSON.stringify(data).substring(0, 200));

          if (data && data.comments && data.comments.length > 0) {
            comments = data.comments.slice(0, 3).map((item, index) => ({
              index: index + 1,
              nickname: item.nickname || item.userAddress || '',
              content: item.content || '',
              date: item.creationTime || item.createdTime || '',
              spec: item.productColor || item.productSize || '',
              starLevel: item.score ? `${item.score}星` : '',
              images: item.images ? item.images.map(img => img.imgUrl) : [],
              source: 'api'
            }));
            console.log('[目标页面] 通过API获取到评论数量:', comments.length);
          } else {
            console.log('[目标页面] API返回数据但没有评论，data:', JSON.stringify(data).substring(0, 100));
          }
        } else {
          console.log('[目标页面] API请求失败，status:', response.status);
        }
      } else {
        console.log('[目标页面] SKU ID为空，无法调用API');
      }
    } catch (apiError) {
      console.log('[目标页面] API获取评论异常，尝试页面采集:', apiError.message);
      console.error('[目标页面] API异常详情:', apiError);
    }

    // 如果API失败，尝试页面采集
    if (comments.length === 0) {
      comments = await getHomepageComments();
    }

    const result = {
      ...basicInfo,
      mainImages,
      detailImages,
      attributes,
      afterSales,
      comments,
      collectionTime: new Date().toISOString(),
      // 添加调试信息
      _debug: {
        titleLength: basicInfo.title.length,
        mainImagesCount: mainImages.length,
        detailImagesCount: detailImages.length,
        attributesCount: Object.keys(attributes).length,
        afterSalesCount: Object.keys(afterSales).length,
        commentsCount: comments.length
      }
    };

    console.log('[目标页面] ========== 采集完成 ==========');
    console.log('[目标页面] SKU:', result.skuId);
    console.log('[目标页面] 标题:', result.title);
    console.log('[目标页面] 标题长度:', result._debug.titleLength);
    console.log('[目标页面] 价格:', result.price);
    console.log('[目标页面] 店铺:', result.shop);
    console.log('[目标页面] 主图数量:', result.mainImages.length);
    console.log('[目标页面] 主图1:', result.mainImages[0] || '无');
    console.log('[目标页面] 详情图数量:', result.detailImages.length);
    console.log('[目标页面] 详情图1:', result.detailImages[0] || '无');
    console.log('[目标页面] 属性数量:', Object.keys(result.attributes).length);
    console.log('[目标页面] 属性示例:', result.attributes);
    console.log('[目标页面] 售后保障:', Object.keys(result.afterSales).length);
    console.log('[目标页面] 评论数量:', result.comments.length);

    // 发送结果
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      console.log('[目标页面] 发送采集结果到 background');
      chrome.runtime.sendMessage({
        type: 'BATCH_COLLECT_RESULT',
        success: true,
        data: result
      }, (response) => {
        if (chrome.runtime.lastError) {
          console.error('[目标页面] 发送消息失败:', chrome.runtime.lastError);
        } else {
          console.log('[目标页面] 发送成功，响应:', response);
        }
      });
    } else {
      console.error('[目标页面] chrome.runtime 不可用！');
    }

    return result;
  } catch (error) {
    console.error('[目标页面] 采集失败:', error);
    console.error('[目标页面] 错误堆栈:', error.stack);

    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.sendMessage({
        type: 'BATCH_COLLECT_RESULT',
        success: false,
        error: error.message
      });
    }

    throw error;
  }
})();
