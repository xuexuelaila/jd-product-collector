/**
 * 商品详情页采集内容脚本
 * 通过 executeScript 的 files 参数注入到目标页面
 * 在目标页面上下文中执行采集
 */

(async function() {
  'use strict';

  console.log('========== [目标页面] 开始采集商品详情 ==========');

  const waitFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function cleanText(text) {
    return (text || '').replace(/\s+/g, ' ').trim();
  }

  function cleanMultilineText(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .split('\n')
      .map((line) => cleanText(line))
      .filter(Boolean)
      .join('\n');
  }

  function isMeaningfulTitle(text) {
    const value = cleanText(text);
    if (!value || value.length < 8 || value.length > 300) return false;

    const invalidKeywords = [
      '最小单价计算器',
      '单价计算器',
      '计算器',
      '数量',
      '金额',
      '小计',
      '优惠明细'
    ];

    return !invalidKeywords.some((keyword) => value.includes(keyword));
  }

  function findElementWithText(selectors, keywords) {
    const selectorList = Array.isArray(selectors) ? selectors : [selectors];
    const keywordList = Array.isArray(keywords) ? keywords : [keywords];
    const seen = new Set();

    for (const selector of selectorList) {
      const elements = document.querySelectorAll(selector);
      for (const element of elements) {
        if (seen.has(element)) continue;
        seen.add(element);

        const text = cleanText(
          element.textContent ||
          element.getAttribute('title') ||
          element.getAttribute('aria-label')
        );

        if (!text) continue;
        if (keywordList.some((keyword) => text.includes(keyword))) {
          return element;
        }
      }
    }

    return null;
  }

  function dispatchMouseClick(element) {
    if (!element) return;

    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((eventName) => {
      const EventCtor = eventName.startsWith('pointer')
        ? (window.PointerEvent || MouseEvent)
        : MouseEvent;
      element.dispatchEvent(new EventCtor(eventName, {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: window
      }));
    });
  }

  function convertToLargeImg(url) {
    if (!url) return '';

    let normalized = String(url).trim();
    if (!normalized) return '';

    if (normalized.startsWith('//')) {
      normalized = 'https:' + normalized;
    } else if (!/^https?:/i.test(normalized) && !normalized.startsWith('data:')) {
      normalized = 'https://' + normalized.replace(/^\/+/, '');
    }

    return normalized
      .replace(/s\d+x\d+/gi, 's800x800')
      .replace(/\/n\d+\//gi, '/n1/')
      .replace(/\/jfs\/t\d+\//gi, '/jfs/t1/');
  }

  function addImage(imageSet, url) {
    const normalized = convertToLargeImg(url);
    if (!normalized) return;
    if (normalized.includes('blank.gif') || normalized.includes('placeholder') || normalized.includes('loading')) {
      return;
    }
    imageSet.add(normalized);
  }

  function getElementImageUrl(element) {
    if (!element) return '';

    return (
      element.getAttribute('data-src') ||
      element.getAttribute('data-lazyload') ||
      element.getAttribute('data-url') ||
      element.getAttribute('src') ||
      element.getAttribute('data-img') ||
      element.src ||
      ''
    );
  }

  function extractBackgroundImages(element, imageSet) {
    const styleSources = [
      element.getAttribute('style') || '',
      window.getComputedStyle(element).backgroundImage || '',
      window.getComputedStyle(element).background || ''
    ];

    styleSources.forEach((styleText) => {
      if (!styleText || styleText === 'none') return;

      const matches = styleText.match(/url\((['"]?)(.*?)\1\)/g) || [];
      matches.forEach((match) => {
        const urlMatch = match.match(/url\((['"]?)(.*?)\1\)/);
        if (urlMatch && urlMatch[2]) {
          addImage(imageSet, urlMatch[2]);
        }
      });
    });
  }

  async function scrollToLoadImages() {
    console.log('[目标页面] 开始滚动加载详情图片...');

    const detailTab = findElementWithText(
      ['li', 'a', 'button', 'div[role="tab"]', '[class*="tab"]'],
      ['商品详情', '详情', '图文详情']
    );

    if (detailTab) {
      try {
        detailTab.click();
        console.log('[目标页面] 已点击详情标签');
        await waitFor(1200);
      } catch (error) {
        console.log('[目标页面] 点击详情标签失败:', error.message);
      }
    }

    const targetElement =
      document.querySelector('#afterSales-new') ||
      document.querySelector('#afterSales') ||
      document.querySelector('#detail-main') ||
      document.querySelector('#graphic-content') ||
      document.querySelector('.detail-content') ||
      document.querySelector('.ssd-module-wrap') ||
      document.querySelector('.ssd-module') ||
      document.querySelector('[class*="afterSales"]') ||
      document.querySelector('[class*="after-sales"]');

    if (!targetElement) {
      console.log('[目标页面] 未找到滚动目标，滚动到页面底部');
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
      await waitFor(2500);
      window.scrollTo({ top: 0, behavior: 'instant' });
      await waitFor(1000);
      return;
    }

    let currentScroll = window.pageYOffset;
    let targetPosition = targetElement.getBoundingClientRect().top + window.pageYOffset;
    const stepHeight = 800;

    while (currentScroll < targetPosition - window.innerHeight + 200) {
      currentScroll = Math.min(currentScroll + stepHeight, targetPosition - window.innerHeight + 200);
      window.scrollTo({ top: currentScroll, behavior: 'instant' });
      await waitFor(350);

      const newPosition = targetElement.getBoundingClientRect().top + window.pageYOffset;
      if (Math.abs(newPosition - targetPosition) > 100) {
        targetPosition = newPosition;
      }
    }

    window.scrollTo({ top: Math.max(0, targetPosition - 120), behavior: 'instant' });
    await waitFor(1500);

    for (let i = 0; i < 3; i++) {
      window.scrollBy(0, 700);
      await waitFor(600);
    }

    window.scrollTo({ top: 0, behavior: 'instant' });
    await waitFor(1200);

    console.log('[目标页面] 详情区域滚动完成');
  }

  function getCleanPageUrl() {
    const match = window.location.href.match(/https:\/\/item\.jd\.(?:com|cn)\/\d+\.html/i);
    return match ? match[0] : window.location.href;
  }

  function getBasicInfo() {
    const skuIdMatch = window.location.pathname.match(/\/(\d+)\.html/);
    const skuId = skuIdMatch ? skuIdMatch[1] : '';
    const currentUrl = getCleanPageUrl();

    let title = '';
    const titleSelectors = [
      '.sku-title-name',
      '.sku-name',
      '.product-intro .sku-name',
      '.itemInfo-wrap .name',
      '.product-intro h1',
      'h1'
    ];

    for (const selector of titleSelectors) {
      const elements = document.querySelectorAll(selector);
      for (const element of elements) {
        const text = cleanText(element.textContent);
        if (isMeaningfulTitle(text)) {
          title = text;
          break;
        }
      }
      if (title) break;
    }

    if (!title) {
      const pageTitle = cleanText(document.title)
        .replace(/\s*【.*?】/g, '')
        .replace(/\s*[_-].*$/, '')
        .replace(/\s*京东.*$/, '')
        .replace(/\s*价格.*$/, '')
        .replace(/\s*报价.*$/, '')
        .trim();

      if (isMeaningfulTitle(pageTitle)) {
        title = pageTitle;
      }
    }

    let price = '';
    const priceSelectors = [
      '.price-warp .price',
      '[class*="price-warp"] .price',
      '.summary-price-wrap .price',
      '[class*="current-price"]',
      '.p-price .price',
      'span[class*="price"]',
      'div[class*="price"]'
    ];

    for (const selector of priceSelectors) {
      const element = document.querySelector(selector);
      if (!element) continue;

      const match = cleanText(element.textContent).match(/[\d.]+/);
      if (match) {
        price = match[0];
        break;
      }
    }

    let originalPrice = '';
    const originalPriceSelectors = [
      '.p-price .price[style*="line-through"]',
      '.price .p-market .del',
      '.market-price',
      '.original-price',
      '[style*="line-through"]'
    ];

    for (const selector of originalPriceSelectors) {
      const element = document.querySelector(selector);
      if (!element) continue;

      const match = cleanText(element.textContent).match(/[\d.]+/);
      if (match) {
        originalPrice = match[0];
        break;
      }
    }

    if (!originalPrice && price) {
      originalPrice = price;
    }

    let shop = '';
    const shopSelectors = [
      '.top-name',
      '.top-name a',
      '.shop-name',
      '[class*="shop-name"]',
      '[class*="shop"] a',
      '.name a',
      '.vendor',
      'a[href*="mall.jd.com"]',
      'a[href*="shop.jd.com"]'
    ];

    for (const selector of shopSelectors) {
      const elements = document.querySelectorAll(selector);
      for (const element of elements) {
        const candidate = cleanText(element.getAttribute('title') || element.textContent);
        if (!candidate) continue;
        if (candidate.includes('计算器') || candidate.includes('数量')) continue;
        shop = candidate;
        break;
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
      url: currentUrl,
      link: currentUrl
    };
  }

  function getMainImages() {
    const images = new Set();
    const gallerySelectors = [
      '.spec-list img',
      '.lh li img',
      '.preview-list img',
      '.image-carousel-track .item img.image',
      '.image-carousel-track .item img',
      '.preview-items img',
      '.lb-img-wrap img'
    ];

    gallerySelectors.forEach((selector) => {
      const elements = document.querySelectorAll(selector);
      elements.forEach((element) => {
        addImage(images, getElementImageUrl(element));
      });
    });

    if (images.size === 0) {
      const primarySelectors = [
        '.preview-wrap .jqzoom img',
        '.preview-wrap img#spec-img',
        '#spec-n1 img',
        '.preview-img img',
        '.preview img',
        '.img-hover img',
        '.imgbox img'
      ];

      for (const selector of primarySelectors) {
        const elements = document.querySelectorAll(selector);
        for (const element of elements) {
          const candidate = convertToLargeImg(getElementImageUrl(element));
          if (candidate && !candidate.includes('placeholder') && !candidate.includes('loading')) {
            images.add(candidate);
            break;
          }
        }
        if (images.size > 0) break;
      }
    }

    if (images.size === 0) {
      const metaImage =
        document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
        document.querySelector('meta[name="og:image"]')?.getAttribute('content') ||
        '';
      const normalizedMetaImage = convertToLargeImg(metaImage);
      if (normalizedMetaImage) {
        images.add(normalizedMetaImage);
      }
    }

    const result = Array.from(images);
    console.log('[目标页面] 主图数量:', result.length);
    return result;
  }

  function getVideos() {
    const videos = [];

    const videoThumbs = document.querySelectorAll('.thumbnails-play-icon, [class*="play-icon"], [class*="video-play"]');
    videoThumbs.forEach((icon) => {
      const item = icon.closest('.item, li, div');
      const image = item ? item.querySelector('img') : null;
      if (image && image.src) {
        videos.push({
          thumbnail: convertToLargeImg(image.src),
          url: '',
          index: videos.length
        });
      }
    });

    const videoElement =
      document.querySelector('#tx-video video') ||
      document.querySelector('video[src]') ||
      document.querySelector('video source');

    if (videoElement) {
      const url = videoElement.src || videoElement.getAttribute('data-src') || '';
      if (url) {
        if (videos.length > 0) {
          videos[0].url = url;
        } else {
          videos.push({
            thumbnail: videoElement.poster || '',
            url,
            index: 0
          });
        }
      }
    }

    return videos;
  }

  function getDetailImages() {
    const images = new Set();

    const containerSelectors = [
      '#detail-main',
      '.detail-content',
      '.ssd-module-wrap',
      '.ssd-element-module',
      '.ssd-module',
      '#graphic-content',
      '#detail',
      '[class*="graphic-content"]',
      '[class*="detail-main"]'
    ];

    containerSelectors.forEach((selector) => {
      const container = document.querySelector(selector);
      if (!container) return;

      console.log('[目标页面] 找到详情容器:', selector);

      const imageElements = container.querySelectorAll('img, source');
      imageElements.forEach((element) => {
        if (element.closest('.preview-list, .image-carousel-track, .imgbox, .spec-list, #comment-root, .comment-item')) {
          return;
        }
        addImage(images, getElementImageUrl(element));
      });

      container.querySelectorAll('*').forEach((element) => {
        extractBackgroundImages(element, images);
      });
    });

    if (images.size === 0) {
      console.log('[目标页面] 容器内未抓到详情图，尝试全局兜底');

      const fallbackSelectors = [
        'img[src*="/sku/"]',
        'img[data-src*="/sku/"]',
        'img[src*="img30.360buyimg.com/sku"]',
        'img[data-src*="img30.360buyimg.com/sku"]',
        '#detail img',
        '#J-detail-content img'
      ];

      fallbackSelectors.forEach((selector) => {
        const elements = document.querySelectorAll(selector);
        elements.forEach((element) => {
          if (element.closest('.preview-list, .image-carousel-track, .imgbox, .spec-list, #comment-root, .comment-item')) {
            return;
          }
          addImage(images, getElementImageUrl(element));
        });
      });
    }

    const result = Array.from(images);
    console.log('[目标页面] 详情图数量:', result.length);
    return result;
  }

  function getAttributes() {
    const attributes = {};

    const containerSelectors = [
      '#product-attribute',
      '#detail .parameter2',
      '.Ptable-item',
      '.parameter2',
      '[class*="parameter"]',
      '[class*="attribute"]',
      '.detail-params'
    ];

    for (const selector of containerSelectors) {
      const container = document.querySelector(selector);
      if (!container) continue;

      const items = container.querySelectorAll('li, .item, tr');
      items.forEach((item) => {
        const label = cleanText(
          item.querySelector('.label, [class*="label"], .name, [class*="name"], th')?.textContent
        );
        const value = cleanText(
          item.querySelector('.value, [class*="value"], .content, [class*="content"], td')?.textContent
        );

        if (label && value && !attributes[label]) {
          attributes[label.replace(/[:：]\s*$/, '')] = value;
          return;
        }

        const text = cleanText(item.textContent);
        const match = text.match(/^([^：:]+)[：:]\s*(.+)$/);
        if (match && !attributes[match[1]]) {
          attributes[cleanText(match[1])] = cleanText(match[2]);
        }
      });

      if (Object.keys(attributes).length > 0) {
        break;
      }
    }

    console.log('[目标页面] 属性数量:', Object.keys(attributes).length);
    return attributes;
  }

  function getAfterSales() {
    const afterSales = [];
    const seen = new Set();

    const addItem = (title, content) => {
      const normalizedTitle = cleanText(title || '');
      const normalizedContent = cleanText(content || '');
      if (!normalizedTitle && !normalizedContent) return;

      const key = `${normalizedTitle}__${normalizedContent}`;
      if (seen.has(key)) return;
      seen.add(key);

      afterSales.push({
        title: normalizedTitle || `售后项目${afterSales.length + 1}`,
        content: normalizedContent || '是'
      });
    };

    const panelContainer = Array.from(document.querySelectorAll('.panel')).find((panel) => {
      const moduleTitle = cleanText(panel.querySelector('.moduleTitle')?.textContent);
      return moduleTitle.includes('售后保障');
    });

    const container =
      panelContainer ||
      document.querySelector('#afterSales-new') ||
      document.querySelector('#afterSales') ||
      document.querySelector('[class*="afterSales"]') ||
      document.querySelector('[class*="after-sales"]') ||
      document.querySelector('.service-policy') ||
      document.querySelector('.promise-box');

    if (!container) {
      console.log('[目标页面] 未找到售后保障容器');
      return afterSales;
    }

    console.log('[目标页面] 找到售后保障容器');

    if (panelContainer) {
      const contentRoot =
        panelContainer.querySelector('.moduleWrapper .content > div') ||
        panelContainer.querySelector('.moduleWrapper .content') ||
        panelContainer.querySelector('.moduleWrapper') ||
        panelContainer;

      const titleBlocks = Array.from(contentRoot.querySelectorAll('strong.blockTitle'));
      titleBlocks.forEach((titleBlock) => {
        const title = cleanText(titleBlock.querySelector('span')?.textContent || titleBlock.textContent);
        const contentParts = [];
        let sibling = titleBlock.nextElementSibling;

        while (sibling && !sibling.matches('strong.blockTitle')) {
          const text = cleanMultilineText(sibling.innerText || sibling.textContent);
          if (text) {
            contentParts.push(text);
          }
          sibling = sibling.nextElementSibling;
        }

        addItem(title, contentParts.join('\n'));
      });

      if (afterSales.length > 0) {
        console.log('[目标页面] 售后保障命中 panel 结构，数量:', afterSales.length);
        return afterSales;
      }
    }

    const titleBlocks = container.querySelectorAll('.blockTitle, h3, .title, dt');
    titleBlocks.forEach((titleBlock) => {
      const title = cleanText(titleBlock.querySelector('span')?.textContent || titleBlock.textContent);
      let content = '';

      let next = titleBlock.nextElementSibling;
      if (next && next.classList.contains('subDetail')) {
        content = cleanText(next.querySelector('dd')?.textContent || next.textContent);
      } else if (next) {
        content = cleanText(next.textContent);
      }

      if (!content) {
        const parent = titleBlock.parentElement;
        if (parent) {
          content = cleanText(parent.querySelector('dd')?.textContent || '');
        }
      }

      addItem(title, content);
    });

    if (afterSales.length === 0) {
      const ddElements = container.querySelectorAll('dd');
      ddElements.forEach((dd) => {
        addItem('', dd.textContent);
      });
    }

    if (afterSales.length === 0) {
      const serviceItems = container.querySelectorAll('.service-item, .policy-item, .promise-item, .item-box');
      serviceItems.forEach((item) => {
        addItem(
          item.querySelector('.title, .name')?.textContent || '',
          item.querySelector('.text, .desc, .content')?.textContent || item.textContent
        );
      });
    }

    console.log('[目标页面] 售后保障数量:', afterSales.length);
    return afterSales;
  }

  function parseCommentCard(item, index, source) {
    const nickname = cleanText(
      item.querySelector('.comment-user .nickname, .user-name, .nickname, .name, .jdc-pc-rate-card-nick')?.textContent
    ) || '匿名';

    const content = cleanText(
      item.querySelector('.info.text-ellipsis-2, .comment-content, .comment-text, .content, .jdc-pc-rate-card-main-desc')?.textContent
    );

    if (!content) return null;

    const date = cleanText(
      item.querySelector('.time, .date, .comment-time, .pub-time, .creation-time, .date.list')?.textContent
    );

    const spec = cleanText(
      item.querySelector('.order-info, .spec, .sku, .product-info, .jdc-pc-rate-card-info .info')?.textContent
    );

    const starLevel = cleanText(
      item.querySelector('.star, .rating, .score, .score-num')?.textContent
    ) || (item.querySelector('.jdc-pc-icon-star-good') ? '好评' : '');

    const images = [];
    item.querySelectorAll('.imgs .term img, .comment-imgs img, .comment-image img, .jd-content-pc-media-list-item img').forEach((image) => {
      const src = getElementImageUrl(image);
      if (!src || src.includes('wq')) return;
      images.push(convertToLargeImg(src));
    });

    const additionalComment = cleanText(
      item.querySelector('.jdc-pc-rate-card-after span:last-child, .additional, [class*="additional"]')?.textContent
    );

    return {
      index,
      nickname,
      content,
      date,
      spec,
      starLevel,
      images,
      additionalComment,
      hasAdditionalComment: Boolean(additionalComment),
      source
    };
  }

  async function collectCommentsFromItem() {
    const comments = [];
    const seen = new Set();

    const commentTab = findElementWithText(
      ['li', 'a', 'button', 'div[role="tab"]', '[class*="tab"]'],
      ['评论', '评价', '商品评价']
    );

    if (commentTab) {
      try {
        commentTab.click();
        await waitFor(1800);
      } catch (error) {
        console.log('[目标页面] 点击评论标签失败:', error.message);
      }
    }

    const commentRoot =
      document.querySelector('#comment-root') ||
      document.querySelector('#comment') ||
      document.querySelector('.comment-box') ||
      document.querySelector('.comment-area');

    if (!commentRoot) {
      console.log('[目标页面] 未找到主页评论容器');
      return comments;
    }

    commentRoot.scrollIntoView({ behavior: 'instant', block: 'center' });
    await waitFor(1200);

    const itemSelectors = [
      'ul.list > li.item',
      '.comment-item',
      '.item-comment',
      '.comment-column-item'
    ];

    let items = [];
    for (const selector of itemSelectors) {
      items = Array.from(commentRoot.querySelectorAll(selector));
      if (items.length > 0) {
        console.log('[目标页面] 主页评论命中选择器:', selector, '数量:', items.length);
        break;
      }
    }

    items.slice(0, 5).forEach((item) => {
      const comment = parseCommentCard(item, comments.length + 1, 'homepage');
      if (!comment) return;

      const key = `${comment.nickname}|${comment.content.substring(0, 50)}`;
      if (seen.has(key)) return;
      seen.add(key);
      comments.push(comment);
    });

    console.log('[目标页面] 主页评论数量:', comments.length);
    return comments;
  }

  async function fetchCommentsByApi(skuId) {
    if (!skuId) return [];

    try {
      const apiUrl = `https://club.jd.com/comment/productPageComments.action?productId=${skuId}&score=0&sortType=5&page=0&pageSize=10`;
      const response = await fetch(apiUrl, { credentials: 'include' });
      if (!response.ok) {
        throw new Error(`评论接口返回 ${response.status}`);
      }

      const data = await response.json();
      const items = Array.isArray(data.comments) ? data.comments : [];

      const comments = items.map((item, index) => ({
        index: index + 1,
        nickname: cleanText(item.nickname || item.userAddress || '匿名'),
        content: cleanText(item.content),
        date: cleanText(item.creationTime || item.createdTime),
        spec: cleanText(item.productColor || item.productSize || ''),
        starLevel: item.score ? `${item.score}星` : '',
        images: Array.isArray(item.images) ? item.images.map((image) => convertToLargeImg(image.imgUrl || image.imgUrlN1 || image.imgUrlOriginal)) : [],
        source: 'api'
      })).filter((item) => item.content);

      console.log('[目标页面] 评论 API 获取数量:', comments.length);
      return comments;
    } catch (error) {
      console.log('[目标页面] 评论 API 获取失败:', error.message);
      return [];
    }
  }

  async function autoClickAndCollectAllComments() {
    console.log('[目标页面] 尝试自动点击全部评价...');

    const commentRoot =
      document.querySelector('#comment-root') ||
      document.querySelector('#comment') ||
      document.querySelector('.comment-box') ||
      document.querySelector('.comment-area');

    let allCommentButton = null;

    const candidateSelectors = [
      '.all-btn',
      '.all-btn div',
      '.comment-more a',
      '.all-comment',
      '.all-comments',
      '[class*="all-comment"]',
      '.comment-summary a'
    ];

    for (const selector of candidateSelectors) {
      const elements = (commentRoot || document).querySelectorAll(selector);
      for (const element of elements) {
        const text = cleanText(element.textContent);
        if (text.includes('全部评价') || text.includes('全部评论') || text === '全部') {
          allCommentButton = element.closest('.all-btn') || element;
          break;
        }
      }
      if (allCommentButton) break;
    }

    if (!allCommentButton) {
      allCommentButton = findElementWithText(
        ['a', 'button', 'span', 'div', 'li'],
        ['全部评价', '全部评论']
      );
    }

    if (!allCommentButton) {
      console.log('[目标页面] 未找到全部评价按钮');
      return [];
    }

    allCommentButton.scrollIntoView({ behavior: 'instant', block: 'center' });
    await waitFor(600);

    try {
      allCommentButton.click();
      dispatchMouseClick(allCommentButton);
    } catch (error) {
      console.log('[目标页面] 点击全部评价失败:', error.message);
      return [];
    }

    await waitFor(3000);

    let popup = null;
    for (let i = 0; i < 20; i++) {
      popup =
        document.querySelector('.jdc-page-overlay._rateListBox_1ygkr_1') ||
        document.querySelector('[class*="rateListBox"]') ||
        document.querySelector('.jdc-page-overlay');

      if (popup) {
        const style = window.getComputedStyle(popup);
        if (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
          break;
        }
      }

      popup = null;
      await waitFor(400);
    }

    if (!popup) {
      console.log('[目标页面] 未检测到评论弹窗');
      return [];
    }

    const scrollableCandidates = [
      popup.querySelector('._rateListContainer_1ygkr_45'),
      popup.querySelector('._list_1ygkr_67'),
      popup.querySelector('[data-virtuoso-scroller="true"]'),
      popup.querySelector('[data-viewport-type="window"]'),
      popup
    ].filter(Boolean);

    const comments = [];
    const seen = new Set();
    let noNewCommentCount = 0;
    let lastMaxRenderedIndex = -1;

    for (let i = 0; i < 60; i++) {
      const cards = popup.querySelectorAll('.jdc-pc-rate-card');
      let newCount = 0;

      cards.forEach((card) => {
        const comment = parseCommentCard(card, comments.length + 1, 'auto_popup');
        if (!comment) return;

        const key = `${comment.nickname}|${comment.content.substring(0, 50)}`;
        if (seen.has(key)) return;
        seen.add(key);
        comments.push(comment);
        newCount++;
      });

      if (comments.length >= 100) {
        break;
      }

      const renderedIndexes = Array.from(
        popup.querySelectorAll('[data-item-index], [data-index]')
      ).map((element) => Number(element.getAttribute('data-item-index') || element.getAttribute('data-index')))
        .filter((value) => Number.isFinite(value));

      const currentMaxRenderedIndex = renderedIndexes.length > 0 ? Math.max(...renderedIndexes) : lastMaxRenderedIndex;
      const lastCard = cards[cards.length - 1];

      if (lastCard) {
        try {
          lastCard.scrollIntoView({ behavior: 'instant', block: 'end' });
        } catch (error) {
          console.log('[目标页面] 评论卡片滚动失败:', error.message);
        }
      }

      scrollableCandidates.forEach((element) => {
        const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
        if (maxScrollTop > 0) {
          element.scrollTop = Math.min(maxScrollTop, element.scrollTop + 1000);
        }
        element.dispatchEvent(new Event('scroll', { bubbles: true }));
        element.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, bubbles: true }));
      });

      await waitFor(2000);

      if (newCount === 0 && currentMaxRenderedIndex <= lastMaxRenderedIndex) {
        noNewCommentCount++;
      } else {
        noNewCommentCount = 0;
      }
      lastMaxRenderedIndex = Math.max(lastMaxRenderedIndex, currentMaxRenderedIndex);

      if (noNewCommentCount >= 6) {
        break;
      }
    }

    const closeButton = popup.querySelector('._closeIcon_1ygkr_39, .jdc-icon-close, [class*="close"]');
    if (closeButton) {
      try {
        closeButton.click();
        dispatchMouseClick(closeButton);
      } catch (error) {
        console.log('[目标页面] 关闭评论弹窗失败:', error.message);
      }
    }

    console.log('[目标页面] 弹窗评论数量:', comments.length);
    return comments;
  }

  function mergeComments(...commentGroups) {
    const merged = [];
    const seen = new Set();

    commentGroups.flat().forEach((comment) => {
      if (!comment || !comment.content) return;

      const key = `${comment.nickname}|${comment.content.substring(0, 50)}`;
      if (seen.has(key)) return;
      seen.add(key);

      merged.push({
        ...comment,
        index: merged.length + 1
      });
    });

    return merged;
  }

  function getCommentDedupKeyV2(comment) {
    return [
      cleanText(comment?.nickname),
      cleanText(comment?.content).slice(0, 120)
    ].filter(Boolean).join('|');
  }

  function mergeCommentsV2(...commentGroups) {
    const merged = [];
    const seen = new Set();

    commentGroups.flat().forEach((comment) => {
      if (!comment || !comment.content) return;

      const key = getCommentDedupKeyV2(comment);
      if (!key || seen.has(key)) return;
      seen.add(key);

      merged.push({
        ...comment,
        index: merged.length + 1
      });
    });

    return merged;
  }

  function isVisibleElementV2(element) {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;

    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }

    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findAfterSalesContainerV2() {
    const panelContainer = Array.from(document.querySelectorAll('.panel')).find((panel) => {
      const moduleTitle = cleanText(panel.querySelector('.moduleTitle')?.textContent);
      return moduleTitle.includes('售后保障');
    });

    if (panelContainer) {
      return panelContainer;
    }

    const moduleTitleElement = Array.from(
      document.querySelectorAll('.moduleTitle, [class*="moduleTitle"], [class*="title"], h2, h3, strong')
    ).find((element) => cleanText(element.textContent).includes('售后保障'));

    return moduleTitleElement?.closest('.panel, section, article, div') || null;
  }

  async function runWithSoftTimeout(label, task, timeoutMs, fallbackValue) {
    let finished = false;

    const timeoutPromise = waitFor(timeoutMs).then(() => {
      if (finished) return fallbackValue;
      throw new Error(`${label}超时`);
    });

    try {
      const result = await Promise.race([
        Promise.resolve().then(task),
        timeoutPromise
      ]);
      finished = true;
      return result;
    } catch (error) {
      finished = true;
      console.log(`[目标页面] ${label}降级返回:`, error.message);
      return typeof fallbackValue === 'function' ? fallbackValue() : fallbackValue;
    }
  }

  async function ensureAfterSalesReadyV2() {
    for (let attempt = 1; attempt <= 5; attempt++) {
      const container =
        findAfterSalesContainerV2() ||
        document.querySelector('#afterSales-new') ||
        document.querySelector('#afterSales') ||
        document.querySelector('[class*="afterSales"]') ||
        document.querySelector('[class*="after-sales"]');

      if (container) {
        try {
          container.scrollIntoView({ behavior: 'instant', block: 'center' });
        } catch (error) {
          console.log('[目标页面] 售后保障滚动失败:', error.message);
        }

        await waitFor(900 + attempt * 200);
        return;
      }

      window.scrollBy(0, 900);
      await waitFor(900);
    }
  }

  async function getAfterSalesV2() {
    const selectors = [
      '#afterSales-new',
      '#afterSales',
      '[class*="afterSales"]',
      '[class*="after-sales"]',
      '.service-policy',
      '.promise-box'
    ];

    const parseContainer = (container) => {
      const afterSales = [];
      const seen = new Set();

      const addItem = (title, content) => {
        const normalizedTitle = cleanText(title || '');
        const normalizedContent = cleanMultilineText(content || '');
        if (!normalizedTitle && !normalizedContent) return;

        const key = `${normalizedTitle}__${normalizedContent}`;
        if (seen.has(key)) return;
        seen.add(key);

        afterSales.push({
          title: normalizedTitle || `售后项目${afterSales.length + 1}`,
          content: normalizedContent || '暂无说明'
        });
      };

      const contentRoot =
        container.querySelector('.moduleWrapper .content > div') ||
        container.querySelector('.moduleWrapper .content') ||
        container.querySelector('.moduleWrapper') ||
        container;

      const titleBlocks = Array.from(
        contentRoot.querySelectorAll('strong.blockTitle, .blockTitle, dt, h3, .title')
      ).filter((element) => {
        const text = cleanText(element.textContent);
        return text && text !== '售后保障';
      });

      titleBlocks.forEach((titleBlock) => {
        const title = cleanText(titleBlock.querySelector('span')?.textContent || titleBlock.textContent);
        const contentParts = [];
        let sibling = titleBlock.nextElementSibling;

        while (sibling && !sibling.matches('strong.blockTitle, .blockTitle, dt, h3, .title')) {
          const text = cleanMultilineText(sibling.innerText || sibling.textContent);
          if (text) {
            contentParts.push(text);
          }
          sibling = sibling.nextElementSibling;
        }

        if (contentParts.length === 0) {
          const parent = titleBlock.parentElement;
          if (parent) {
            Array.from(parent.querySelectorAll('dd, .subDetail, p, li, .inlineRow')).forEach((element) => {
              const text = cleanMultilineText(element.innerText || element.textContent);
              if (text) {
                contentParts.push(text);
              }
            });
          }
        }

        addItem(title, contentParts.join('\n'));
      });

      if (afterSales.length === 0) {
        const detailText = Array.from(
          contentRoot.querySelectorAll('.subDetail, dd, p, li, .inlineRow, .service-item, .policy-item, .promise-item')
        )
          .map((element) => cleanMultilineText(element.innerText || element.textContent))
          .filter(Boolean)
          .join('\n');

        if (detailText) {
          addItem('售后保障', detailText);
        }
      }

      if (afterSales.length === 0) {
        const fullText = cleanMultilineText(container.innerText || container.textContent)
          .replace(/^售后保障\s*/, '')
          .trim();

        if (fullText) {
          addItem('售后保障', fullText);
        }
      }

      return afterSales;
    };

    for (let attempt = 1; attempt <= 6; attempt++) {
      const container =
        findAfterSalesContainerV2() ||
        selectors.map((selector) => document.querySelector(selector)).find(Boolean) ||
        null;

      if (container) {
        try {
          container.scrollIntoView({ behavior: 'instant', block: 'center' });
        } catch (error) {
          console.log('[目标页面] 售后保障滚动失败:', error.message);
        }

        await waitFor(700 + attempt * 250);

        const parsed = parseContainer(container);
        if (parsed.length > 0) {
          console.log('[目标页面] 售后保障数量:', parsed.length);
          return parsed;
        }
      }

      window.scrollBy(0, 700);
      await waitFor(900);
    }

    const fallbackItems = [];
    const supportText = cleanMultilineText(
      Array.from(document.querySelectorAll('.J-promise-icon, .promise-icon, #summary-service, #J_SelfAssuredPurchase, #J_LogisticsService'))
        .map((element) => element.innerText || element.textContent)
        .join('\n')
    );

    if (supportText) {
      fallbackItems.push({
        title: '服务承诺',
        content: supportText
      });
    }

    const metaDescription = cleanText(document.querySelector('meta[name="description"]')?.getAttribute('content'));
    if (metaDescription && /(正品行货|全国配送|全国联保|售后|保修)/.test(metaDescription)) {
      fallbackItems.push({
        title: '页面说明',
        content: metaDescription
      });
    }

    if (fallbackItems.length > 0) {
      const seenFallback = new Set();
      console.log('[目标页面] 售后保障使用兜底数据，数量:', fallbackItems.length);
      return fallbackItems.filter((item) => {
        const key = `${cleanText(item.title)}|${cleanText(item.content)}`;
        if (!key || seenFallback.has(key)) return false;
        seenFallback.add(key);
        return true;
      }).map((item, index) => ({
        title: item.title || `售后项目${index + 1}`,
        content: item.content || '暂无说明'
      }));
    }

    console.log('[目标页面] 售后保障数量: 0');
    return [];
  }

  function parseApiCommentV2(item, index, source) {
    const content = cleanText(item?.content);
    if (!content) return null;

    const additionalSource =
      item.afterUserComment ||
      item.afterComment ||
      item.appendComment ||
      item.appendInfo ||
      null;

    const additionalComment = cleanText(
      typeof additionalSource === 'string'
        ? additionalSource
        : additionalSource?.content ||
          additionalSource?.commentContent ||
          additionalSource?.afterComment ||
          ''
    );

    const images = (Array.isArray(item.images) ? item.images : Array.isArray(item.imageList) ? item.imageList : [])
      .map((image) => convertToLargeImg(
        image?.imgUrl ||
        image?.imgUrlN1 ||
        image?.imgUrlOriginal ||
        image?.url ||
        image?.bigImgUrl
      ))
      .filter((url) => url && !url.includes('wq'));

    const specParts = [
      cleanText(item.referenceName),
      cleanText(item.productColor),
      cleanText(item.productSize)
    ].filter(Boolean);

    return {
      index,
      nickname: cleanText(item.nickname || item.displayUserNickName || item.userAddress || '匿名'),
      content,
      date: cleanText(item.creationTime || item.createdTime || item.referenceTime),
      spec: specParts.join(' | '),
      starLevel: item.score ? `${item.score}星` : '',
      images,
      additionalComment,
      hasAdditionalComment: Boolean(additionalComment),
      source
    };
  }

  async function fetchCommentsByApiV2(skuId, targetCount = 100, existingComments = []) {
    if (!skuId || targetCount <= 0) return [];

    const comments = [];
    const seen = new Set(
      existingComments
        .map((comment) => getCommentDedupKeyV2(comment))
        .filter(Boolean)
    );

    const pageSize = 10;
    const maxPages = Math.max(1, Math.ceil(targetCount / pageSize) + 2);

    for (let page = 0; page < maxPages && existingComments.length + comments.length < targetCount; page++) {
      try {
        const apiUrl = `https://club.jd.com/comment/productPageComments.action?productId=${skuId}&score=0&sortType=5&page=${page}&pageSize=${pageSize}`;
        const response = await fetch(apiUrl, { credentials: 'include' });
        if (!response.ok) {
          throw new Error(`评论接口返回 ${response.status}`);
        }

        const rawText = await response.text();
        let data = null;

        try {
          data = JSON.parse(rawText);
        } catch (error) {
          const jsonMatch = rawText.match(/\{[\s\S]*\}$/);
          if (jsonMatch) {
            data = JSON.parse(jsonMatch[0]);
          }
        }

        const items = Array.isArray(data?.comments) ? data.comments : [];
        if (items.length === 0) {
          break;
        }

        let pageAdded = 0;
        items.forEach((item) => {
          const comment = parseApiCommentV2(
            item,
            existingComments.length + comments.length + 1,
            `api_page_${page + 1}`
          );

          if (!comment) return;

          const key = getCommentDedupKeyV2(comment);
          if (!key || seen.has(key)) return;

          seen.add(key);
          comments.push(comment);
          pageAdded++;
        });

        console.log('[目标页面] 评论 API 第', page + 1, '页新增:', pageAdded, '累计:', comments.length);

        if (items.length < pageSize) {
          break;
        }

        await waitFor(250);
      } catch (error) {
        console.log('[目标页面] 评论 API 获取失败:', error.message);
        break;
      }
    }

    console.log('[目标页面] 评论 API 获取数量:', comments.length);
    return comments;
  }

  function findCommentPopupV2() {
    const popupCandidates = Array.from(
      document.querySelectorAll('.jdc-page-overlay, [class*="rateListBox"], [class*="overlay"], [class*="popup"]')
    );

    return popupCandidates.find((popup) => {
      if (!isVisibleElementV2(popup)) return false;

      const title = cleanText(
        popup.querySelector('._titleName_1ygkr_31, [class*="titleName"], ._title_1ygkr_22, [class*="title"]')?.textContent ||
        popup.textContent
      );

      return title.includes('商品评价') || Boolean(popup.querySelector('.jdc-pc-rate-card'));
    }) || null;
  }

  async function autoClickAndCollectAllCommentsV2(targetCount = 100) {
    const commentRoot =
      document.querySelector('#comment-root') ||
      document.querySelector('#comment') ||
      document.querySelector('.comment-box') ||
      document.querySelector('.comment-area');

    let allCommentButton = null;
    const candidateSelectors = [
      '.all-btn',
      '.all-btn div',
      '.comment-more a',
      '.all-comment',
      '.all-comments',
      '[class*="all-comment"]',
      '.comment-summary a'
    ];

    for (const selector of candidateSelectors) {
      const elements = (commentRoot || document).querySelectorAll(selector);
      for (const element of elements) {
        const text = cleanText(element.textContent);
        if (text.includes('全部评价') || text.includes('全部评论') || text === '全部') {
          allCommentButton = element.closest('.all-btn') || element;
          break;
        }
      }
      if (allCommentButton) break;
    }

    if (!allCommentButton) {
      allCommentButton = findElementWithText(
        ['a', 'button', 'span', 'div', 'li'],
        ['全部评价', '全部评论']
      );
    }

    if (!allCommentButton) {
      console.log('[目标页面] 未找到全部评价按钮');
      return [];
    }

    const clickTargets = [
      allCommentButton,
      allCommentButton.querySelector('div'),
      allCommentButton.firstElementChild,
      allCommentButton.parentElement
    ].filter(Boolean);

    let popup = findCommentPopupV2();

    for (let attempt = 0; attempt < 4 && !popup; attempt++) {
      for (const target of clickTargets) {
        try {
          target.scrollIntoView({ behavior: 'instant', block: 'center' });
          await waitFor(200);
          dispatchMouseClick(target);
          if (typeof target.click === 'function') {
            target.click();
          }
        } catch (error) {
          console.log('[目标页面] 点击全部评价失败:', error.message);
        }

        await waitFor(900);
        popup = findCommentPopupV2();
        if (popup) break;
      }
    }

    if (!popup) {
      console.log('[目标页面] 未检测到评论弹窗');
      return [];
    }

    for (let i = 0; i < 10; i++) {
      if (popup.querySelector('.jdc-pc-rate-card')) {
        break;
      }
      await waitFor(400);
    }

    const scrollableCandidates = Array.from(new Set([
      popup.querySelector('._rateListContainer_1ygkr_45'),
      popup.querySelector('._list_1ygkr_67'),
      popup.querySelector('[data-virtuoso-scroller="true"]'),
      popup.querySelector('[data-viewport-type="window"]'),
      popup
    ].filter(Boolean)));

    const comments = [];
    const seen = new Set();
    let stallCount = 0;
    const startedAt = Date.now();
    const maxDurationMs = 35000;

    for (let i = 0; i < 60; i++) {
      if (Date.now() - startedAt > maxDurationMs) {
        console.log('[目标页面] 评论弹窗达到时间上限，提前结束，当前数量:', comments.length);
        break;
      }

      const cards = Array.from(popup.querySelectorAll('.jdc-pc-rate-card'));
      let newCount = 0;

      cards.forEach((card) => {
        const comment = parseCommentCard(card, comments.length + 1, 'auto_popup_v2');
        if (!comment) return;

        const key = getCommentDedupKeyV2(comment);
        if (!key || seen.has(key)) return;

        seen.add(key);
        comments.push(comment);
        newCount++;
      });

      if (comments.length >= targetCount) {
        break;
      }

      const lastCard = cards[cards.length - 1];
      if (lastCard) {
        try {
          lastCard.scrollIntoView({ behavior: 'instant', block: 'end' });
        } catch (error) {
          console.log('[目标页面] 评论滚动失败:', error.message);
        }
      }

      scrollableCandidates.forEach((element) => {
        const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
        if (maxScrollTop > 0) {
          element.scrollTop = Math.min(maxScrollTop, element.scrollTop + Math.max(1000, element.clientHeight * 1.8));
        }
        element.dispatchEvent(new Event('scroll', { bubbles: true }));
        element.dispatchEvent(new WheelEvent('wheel', { deltaY: 640, bubbles: true }));
      });

      await waitFor(newCount > 0 ? 750 : 500);
      stallCount = newCount === 0 ? stallCount + 1 : 0;

      if (stallCount >= 6) {
        break;
      }
    }

    const closeButton = popup.querySelector('._closeIcon_1ygkr_39, .jdc-icon-close, [class*="close"]');
    if (closeButton) {
      try {
        closeButton.click();
        dispatchMouseClick(closeButton);
      } catch (error) {
        console.log('[目标页面] 关闭评论弹窗失败:', error.message);
      }
    }

    console.log('[目标页面] 弹窗评论数量:', comments.length);
    return comments.slice(0, targetCount);
  }

  function getWarranty(attributes, afterSales) {
    for (const [key, value] of Object.entries(attributes)) {
      if (key.includes('质保') || key.includes('保修') || key.includes('保修期')) {
        return value;
      }
    }

    for (const item of afterSales) {
      const text = `${item.title} ${item.content}`;
      const match = text.match(/(\d+\s*年质保|\d+\s*年保修|\d+\s*年)/);
      if (match) {
        return match[1];
      }
    }

    return '';
  }

  try {
    const basicInfo = getBasicInfo();
    const mainImages = getMainImages();
    const videos = getVideos();

    const homepageComments = await runWithSoftTimeout('主页评论', () => collectCommentsFromItem(), 12000, []);
    const popupComments = await runWithSoftTimeout('评论弹层', () => autoClickAndCollectAllCommentsV2(100), 60000, []);
    const previewComments = mergeCommentsV2(popupComments, homepageComments);
    const apiComments = previewComments.length < 100
      ? await runWithSoftTimeout(
        '评论API',
        () => fetchCommentsByApiV2(basicInfo.skuId, 100, previewComments),
        20000,
        []
      )
      : [];
    const homepageFallbackComments = popupComments.length === 0 && apiComments.length === 0
      ? homepageComments
      : [];
    const comments = mergeCommentsV2(popupComments, apiComments, homepageFallbackComments).slice(0, 100);

    const result = {
      _itemDetail: true,
      skuId: basicInfo.skuId,
      title: basicInfo.title,
      shop: basicInfo.shop,
      url: basicInfo.url,
      link: basicInfo.link,
      mainImages,
      videos,
      comments,
      collectionTime: new Date().toISOString(),
      _debug: {
        titleLength: basicInfo.title.length,
        mainImagesCount: mainImages.length,
        commentsCount: comments.length,
        videosCount: videos.length
      }
    };

    console.log('[目标页面] ========== 采集完成 ==========');
    console.log('[目标页面] SKU:', result.skuId);
    console.log('[目标页面] 标题:', result.title);
    console.log('[目标页面] 店铺:', result.shop);
    console.log('[目标页面] 主图数量:', result.mainImages.length);
    console.log('[目标页面] 视频数量:', result.videos.length);
    console.log('[目标页面] 评论数量:', result.comments.length);

    if (typeof chrome !== 'undefined' && chrome.runtime) {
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
