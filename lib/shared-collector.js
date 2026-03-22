/**
 * 共享采集函数
 * 用于批量采集和单个采集
 */

// 将 scrapeItemDetail 函数的主要逻辑提取为字符串，用于注入到页面中执行
// 注意：这个脚本会立即执行（IIFE），并返回一个 Promise
const ITEM_DETAIL_COLLECTOR_SCRIPT = `
(async function() {
  console.log('========== 开始采集商品详情 ==========');

  // 等待函数
  const waitFor = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  // 滚动到售后保障位置，加载详情图
  async function scrollToLoadImages() {
    console.log('开始滚动加载详情图...');
    const afterSalesElement = document.querySelector('#afterSales-new');
    if (afterSalesElement) {
      afterSalesElement.scrollIntoView({ behavior: 'smooth', block: 'end' });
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
  }

  // 转换图片URL为大图
  function convertToLargeImg(url) {
    if (!url) return '';
    if (url.startsWith('//')) url = 'https:' + url;
    return url
      .replace(/s\\d+x\\d+/g, 's800x800')
      .replace(/\\/n\\d+\\//g, '/n1/')
      .replace(/\\/jfs\\/t\\d+\\//g, '/jfs/t1/');
  }

  // 获取商品基本信息
  function getBasicInfo() {
    // 从URL获取SKU ID
    const skuIdMatch = window.location.pathname.match(/\\/(\\d+)\\.html/);
    const skuId = skuIdMatch ? skuIdMatch[1] : '';

    // 获取标题
    let title = '';
    const titleSelectors = ['.sku-name', 'h1', '.itemInfo-wrap .name'];
    for (const selector of titleSelectors) {
      const el = document.querySelector(selector);
      if (el) {
        title = el.textContent.trim();
        break;
      }
    }

    // 获取价格
    let price = '';
    const priceEl = document.querySelector('.price .p-price .price') ||
                   document.querySelector('.price-now') ||
                   document.querySelector('.p-price strong');
    if (priceEl) price = priceEl.textContent.trim();

    // 获取原价
    let originalPrice = '';
    const originalPriceEl = document.querySelector('.price .p-market .del') ||
                           document.querySelector('.market-price');
    if (originalPriceEl) originalPrice = originalPriceEl.textContent.trim();
    if (!originalPrice && price) originalPrice = price;

    // 获取店铺名
    let shop = '';
    const shopEl = document.querySelector('.top-name a') ||
                  document.querySelector('[class*="shop"] a') ||
                  document.querySelector('.name a');
    if (shopEl) shop = shopEl.textContent.trim() || shopEl.getAttribute('title');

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
    return Array.from(images);
  }

  // 获取详情图
  function getDetailImages() {
    const images = new Set();
    const selectors = ['#detail-main img', '.detail-content img', '.ssd-module img'];

    for (const selector of selectors) {
      const els = document.querySelectorAll(selector);
      els.forEach(el => {
        const url = el.getAttribute('data-src') || el.getAttribute('src') || el.src;
        if (url && url.includes('360buyimg')) {
          images.add(convertToLargeImg(url));
        }
      });
    }

    // 检查CSS背景图
    const bgElements = document.querySelectorAll('#detail-main, .detail-content');
    bgElements.forEach(el => {
      const bg = window.getComputedStyle(el).backgroundImage;
      if (bg && bg !== 'none') {
        const url = bg.match(/url\\(['"]?([^'"]+)['"]?\\)/);
        if (url && url[2].includes('360buyimg')) {
          images.add(convertToLargeImg(url[2]));
        }
      }
    });

    return Array.from(images);
  }

  // 获取详情图片
  function getDetailImages() {
    const images = new Set();

    // 检查多个可能的容器
    const containers = ['#detail-main', '.detail-content', '.ssd-module', '#graphic-content'];

    for (const container of containers) {
      const containerEl = document.querySelector(container);
      if (!containerEl) continue;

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
          const match = bg.match(/url\\(['"]?([^'"]+)['"]?\\)/);
          if (match && match[2] && match[2].includes('360buyimg')) {
            const url = convertToLargeImg(match[2]);
            if (url) images.add(url);
          }
        }
      });
    }

    return Array.from(images);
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
        const lines = text.split('\\n');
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

    return attributes;
  }

  // 获取售后保障
  function getAfterSales() {
    const afterSales = {};

    const container = document.querySelector('#afterSales-new');
    if (!container) return afterSales;

    const titles = container.querySelectorAll('.blockTitle, h3');
    const dds = container.querySelectorAll('dd');

    if (titles.length > 0 && dds.length > 0) {
      titles.forEach((title, i) => {
        const dd = dds[i];
        if (dd) {
          const key = title.textContent.trim();
          const val = dd.textContent.trim();
          if (key && val) afterSales[key] = val;
        }
      });
    } else {
      // 直接提取所有 dd
      const allDd = container.querySelectorAll('dd');
      allDd.forEach(dd => {
        const text = dd.textContent.trim();
        if (text) afterSales[text] = '是';
      });
    }

    return afterSales;
  }

  // 获取主页评论（最多3条）
  function getHomepageComments() {
    const comments = [];

    try {
      const commentContainer = document.querySelector('.comment-item, .item-comment, #comment");
      if (!commentContainer) return comments;

      const commentItems = commentContainer.querySelectorAll('.comment-item, .comment-content');

      commentItems.forEach((item, index) => {
        if (index >= 3) return;

        const nicknameEl = item.querySelector('.user-name, .nickname, .name');
        const contentEl = item.querySelector('.comment-content, .comment-text, .content');
        const dateEl = item.querySelector('.time, .date, .comment-time');
        const specEl = item.querySelector('.order-info, .spec, .sku');
        const starEl = item.querySelector('.star, .rating');

        const images = [];
        const imageEls = item.querySelectorAll('.comment-imgs img, .comment-image img');
        imageEls.forEach(imgEl => {
          const url = imgEl.getAttribute('data-src') || imgEl.src;
          if (url) images.push(url);
        });

        comments.push({
          index: index + 1,
          nickname: nicknameEl ? nicknameEl.textContent.trim() : '',
          content: contentEl ? contentEl.textContent.trim() : '',
          date: dateEl ? dateEl.textContent.trim() : '',
          spec: specEl ? specEl.textContent.trim() : '',
          starLevel: starEl ? starEl.textContent.trim() : '',
          images,
          source: 'homepage'
        });
      });
    } catch (error) {
      console.error('获取主页评论失败:', error);
    }

    return comments;
  }

  // 主采集函数
  try {
    console.log('1. 开始滚动加载详情图...');
    await scrollToLoadImages();

    console.log('2. 获取商品基本信息...');
    const basicInfo = getBasicInfo();

    console.log('3. 获取主图...');
    const mainImages = getMainImages();

    console.log('4. 获取详情图...');
    const detailImages = getDetailImages();

    console.log('5. 获取商品属性...');
    const attributes = getAttributes();

    console.log('6. 获取售后保障...');
    const afterSales = getAfterSales();

    console.log('7. 获取主页评论...');
    const comments = getHomepageComments();

    const result = {
      ...basicInfo,
      mainImages,
      detailImages,
      attributes,
      afterSales,
      comments,
     采集时间: new Date().toISOString()
    };

    console.log('========== 采集完成 ==========');
    console.log('SKU:', result.skuId);
    console.log('标题:', result.title);
    console.log('价格:', result.price);
    console.log('主图数量:', result.mainImages.length);
    console.log('详情图数量:', result.detailImages.length);
    console.log('属性数量:', Object.keys(result.attributes).length);
    console.log('售后保障:', Object.keys(result.afterSales).length);
    console.log('评论数量:', result.comments.length);

    // 发送结果
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.sendMessage({
        type: 'BATCH_COLLECT_RESULT',
        success: true,
        data: result
      });
    }

    return result;
  } catch (error) {
    console.error('采集失败:', error);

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
`;

// 导出采集脚本
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ITEM_DETAIL_COLLECTOR_SCRIPT };
} else {
  window.ITEM_DETAIL_COLLECTOR_SCRIPT = ITEM_DETAIL_COLLECTOR_SCRIPT;
}
