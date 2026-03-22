// ========== DEBUG: popup.js 加载检测 ==========
console.log('✅ popup.js 已加载!');
console.log('当前时间:', new Date().toLocaleTimeString());
// ============================================

console.log('🟡 初始化全局变量...');

// 存储采集的数据
let collectedData = [];
const DEFAULT_ROOT_FOLDER = 'jd-products';

function isItemDetailUrl(url) {
  const value = String(url || '');
  return (value.includes('item.jd.com') || value.includes('item.jd.cn')) && /\/\d+\.html/i.test(value);
}

function isUnionClickUrl(url) {
  try {
    return new URL(String(url || '')).hostname === 'union-click.jd.com';
  } catch {
    return false;
  }
}

// ============ 页面检测 ============
console.log('🟡 定义 checkCurrentTab 函数...');
async function checkCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab && tab.url ? tab.url : '';

  // 调试信息
  console.log('当前URL:', url);
  console.log('URL包含item.jd.com:', url.includes('item.jd.com'));
  console.log('URL包含item.jd.cn:', url.includes('item.jd.cn'));
  console.log('正则匹配结果:', /\/(\d+)\.html/.test(url));

  const isJdItem = isItemDetailUrl(url);
  const isUnionClick = isUnionClickUrl(url);

  const collectBtn = document.getElementById('collectBtn');
  const status = document.getElementById('status');

  if (isJdItem) {
    collectBtn.disabled = false;
    status.textContent = '商品详情页 - 可采集头图、视频、100条评论';
    status.className = 'status';
  } else if (isUnionClick) {
    collectBtn.disabled = false;
    status.textContent = '检测到京东联盟跳转链接 - 点击后将自动跳转并采集';
    status.className = 'status';
  } else {
    collectBtn.disabled = true;
    status.textContent = '请打开京东商品详情页或京东联盟跳转链接';
    status.className = 'status error';
  }
}

// ============ 采集主函数 ============

// 带超时的脚本执行
function executeScriptWithTimeout(tabId, func, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('采集超时，请刷新页面后重试'));
    }, timeout);

    chrome.scripting.executeScript({
      target: { tabId: tabId },
      function: func,
      world: 'MAIN'
    }).then(results => {
      clearTimeout(timer);
      resolve(results);
    }).catch(error => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

async function waitForItemPageFromTab(tabId, timeout = 20000) {
  const currentTab = await chrome.tabs.get(tabId).catch(() => null);
  if (currentTab?.url && isItemDetailUrl(currentTab.url)) {
    return currentTab.url;
  }

  return new Promise((resolve, reject) => {
    let timer = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      chrome.tabs.onUpdated.removeListener(handleUpdated);
    };

    const handleUpdated = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) return;
      const candidateUrl = changeInfo.url || tab?.url || '';
      if (isItemDetailUrl(candidateUrl)) {
        cleanup();
        resolve(candidateUrl);
      }
    };

    timer = setTimeout(() => {
      cleanup();
      reject(new Error('跳转商品详情页超时'));
    }, timeout);

    chrome.tabs.onUpdated.addListener(handleUpdated);
  });
}

function sanitizeFilename(value, fallback = 'untitled') {
  const sanitized = String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);

  return sanitized || fallback;
}

function getSelectedRootFolder() {
  const input = document.getElementById('rootFolderInput');
  return sanitizeFilename(input?.value || DEFAULT_ROOT_FOLDER, DEFAULT_ROOT_FOLDER);
}

async function persistRootFolderSelection() {
  const rootFolder = getSelectedRootFolder();
  await chrome.storage.local.set({ preferredRootFolder: rootFolder });
  return rootFolder;
}

function getMediaExtension(url, fallback = 'jpg') {
  try {
    const pathname = new URL(url).pathname || '';
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    if (match) return match[1].toLowerCase();
  } catch (error) {
    console.warn('解析媒体扩展名失败:', url, error.message);
  }

  return fallback;
}

function getNormalizedImageExtension(url, mimeType = '') {
  const normalizedMime = String(mimeType || '').toLowerCase();
  if (normalizedMime.includes('png')) return 'png';
  if (normalizedMime.includes('jpeg') || normalizedMime.includes('jpg')) return 'jpg';

  const ext = getMediaExtension(url, 'jpg');
  if (ext === 'png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpg';
  return 'jpg';
}

function getProductFolderName(item) {
  return sanitizeFilename(item?.title || item?.skuId || '商品', '商品');
}

function getProductIdentityKey(item, rootFolder = DEFAULT_ROOT_FOLDER) {
  const productKey = sanitizeFilename(item?.skuId || item?.url || item?.title || 'unknown-product', 'unknown-product');
  return `${sanitizeFilename(rootFolder, DEFAULT_ROOT_FOLDER)}::${productKey}`;
}

async function getDownloadedProductMap() {
  const result = await chrome.storage.local.get(['downloadedProductMap']);
  return result.downloadedProductMap && typeof result.downloadedProductMap === 'object'
    ? result.downloadedProductMap
    : {};
}

async function markProductDownloaded(item, folder, rootFolder = DEFAULT_ROOT_FOLDER) {
  const map = await getDownloadedProductMap();
  map[getProductIdentityKey(item, rootFolder)] = {
    title: item?.title || '',
    folder: folder || '',
    downloadedAt: new Date().toISOString()
  };
  await chrome.storage.local.set({ downloadedProductMap: map });
}

function buildProductAssetQueue(item) {
  const queue = [];
  const mainImages = Array.isArray(item?.mainImages) ? item.mainImages : [];
  const videos = Array.isArray(item?.videos) ? item.videos : [];

  mainImages.forEach((url, index) => {
    if (!url) return;
    queue.push({
      kind: '头图',
      url,
      filenameBase: `商品头图/${String(index + 1).padStart(2, '0')}`
    });
  });

  videos.forEach((video, index) => {
    const videoUrl = video?.url;
    if (!videoUrl) return;
    queue.push({
      kind: '视频',
      url: videoUrl,
      filename: `商品视频/${String(index + 1).padStart(2, '0')}.${getMediaExtension(videoUrl, 'mp4')}`
    });
  });

  return queue;
}

async function downloadTextAsset(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);

  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function downloadBlobAsset(blob, filename) {
  const url = URL.createObjectURL(blob);

  try {
    await chrome.downloads.download({
      url,
      filename,
      saveAs: false,
      conflictAction: 'uniquify'
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function normalizeImageBlob(blob, url) {
  const targetExt = getNormalizedImageExtension(url, blob?.type || '');
  const sourceType = String(blob?.type || '').toLowerCase();

  if (sourceType.includes('png') || sourceType.includes('jpeg') || sourceType.includes('jpg')) {
    return { blob, extension: targetExt };
  }

  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  const outputType = targetExt === 'png' ? 'image/png' : 'image/jpeg';
  const convertedBlob = await new Promise((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('图片格式转换失败'));
    }, outputType, 0.92);
  });

  return { blob: convertedBlob, extension: targetExt };
}

async function downloadImageAsset(url, filenameWithoutExt) {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) {
    throw new Error(`图片下载失败: ${response.status}`);
  }

  const sourceBlob = await response.blob();
  const normalized = await normalizeImageBlob(sourceBlob, url);
  await downloadBlobAsset(normalized.blob, `${filenameWithoutExt}.${normalized.extension}`);
}

async function downloadCollectedPackage(item, options = {}) {
  const baseFolder = sanitizeFilename(options.baseFolder || DEFAULT_ROOT_FOLDER, DEFAULT_ROOT_FOLDER);
  const rootFolder = `${baseFolder}/${getProductFolderName(item)}`;
  const queue = buildProductAssetQueue(item);
  const downloadedMap = await getDownloadedProductMap();
  const identityKey = getProductIdentityKey(item, baseFolder);

  if (downloadedMap[identityKey]) {
    return { rootFolder, success: 0, failed: 0, total: 0, skipped: true };
  }

  await downloadTextAsset(
    JSON.stringify(Array.isArray(item.comments) ? item.comments.slice(0, 100) : [], null, 2),
    `${rootFolder}/商品评论.json`,
    'application/json;charset=utf-8;'
  );

  await downloadTextAsset(
    JSON.stringify({
      skuId: item.skuId || '',
      title: item.title || '',
      shop: item.shop || '',
      url: item.url || item.link || '',
      collectionTime: item.collectionTime || new Date().toISOString()
    }, null, 2),
    `${rootFolder}/商品信息.json`,
    'application/json;charset=utf-8;'
  );

  let success = 0;
  let failed = 0;

  for (const asset of queue) {
    try {
      if (asset.kind === '头图') {
        await downloadImageAsset(asset.url, `${rootFolder}/${asset.filenameBase}`);
      } else {
        await chrome.downloads.download({
          url: asset.url,
          filename: `${rootFolder}/${asset.filename}`,
          saveAs: false,
          conflictAction: 'uniquify'
        });
      }
      success++;
    } catch (error) {
      failed++;
      console.error('下载资源失败:', asset.url, error);
    }

    if (typeof options.onProgress === 'function') {
      options.onProgress({ success, failed, total: queue.length, asset, rootFolder });
    }

    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  if (failed === 0) {
    await markProductDownloaded(item, rootFolder, baseFolder);
  }
  return { rootFolder, success, failed, total: queue.length, skipped: false };
}

async function collectProducts() {
  const status = document.getElementById('status');
  const collectBtn = document.getElementById('collectBtn');
  const collectCount = document.getElementById('collectCount');

  status.textContent = '正在采集商品头图、视频和评论...';
  status.className = 'status loading';
  collectBtn.disabled = true;

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    let url = tab.url || '';

    console.log('采集检测 - 当前URL:', url);

    if (isUnionClickUrl(url)) {
      status.textContent = '正在等待联盟链接跳转到商品详情页...';
      url = await waitForItemPageFromTab(tab.id, 25000);
    }

    if (!isItemDetailUrl(url)) {
      throw new Error('请打开京东商品详情页或京东联盟跳转链接后再采集');
    }

    const results = await executeScriptWithTimeout(tab.id, scrapeItemDetail, 120000);

    const resultData = results && results[0] && results[0].result;

    if (resultData && resultData._debug) {
      status.textContent = '调试: ' + resultData._debug;
      status.className = 'status error';
    } else if (resultData && resultData._itemDetail) {
      collectedData = [resultData];
      await chrome.storage.local.set({ collectedProducts: collectedData });
      collectCount.textContent = 1;
      status.textContent = `采集完成，开始保存到本地：${resultData.title || resultData.skuId || '商品'}`;
      status.className = 'status success';

      const rootFolder = await persistRootFolderSelection();
      const downloadResult = await downloadCollectedPackage(resultData, {
        baseFolder: rootFolder,
        onProgress: ({ success, failed, total }) => {
          if (total > 0) {
            status.textContent = `正在保存本地文件: ${success + failed}/${total}`;
          }
        }
      });

      if (downloadResult.skipped) {
        status.textContent = `已跳过已下载商品: ${downloadResult.rootFolder}`;
        status.className = 'status';
      } else {
        status.textContent = `已保存到下载目录: ${downloadResult.rootFolder}`;
        status.className = 'status success';
      }
    } else {
      status.textContent = '采集失败，请刷新页面后重试';
      status.className = 'status error';
    }
  } catch (error) {
    status.textContent = '采集失败: ' + error.message;
    status.className = 'status error';
    console.error('采集错误:', error);
  }

  collectBtn.disabled = false;
}

// ============ 采集更多评论（从全部评价弹窗） ============
console.log('🟡 定义 collectMoreComments 函数...');
async function collectMoreComments() {
  const status = document.getElementById('status');
  const collectBtn = document.getElementById('collectBtn');
  const collectMoreCommentsBtn = document.getElementById('collectMoreCommentsBtn');
  const exportBtn = document.getElementById('exportBtn');
  const collectCountEl = document.getElementById('collectCount');

  collectBtn.disabled = true;
  collectMoreCommentsBtn.disabled = true;
  exportBtn.disabled = true;

  try {
    status.textContent = '正在采集评论...';
    status.className = 'status loading';

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) {
      throw new Error('无法获取当前标签页');
    }

    // 检查是否在商品详情页
    const isItemPage = tab.url && (tab.url.includes('item.jd.com') || tab.url.includes('item.jd.cn'));
    if (!isItemPage) {
      throw new Error('请先打开商品详情页，点击"全部评价"打开评论弹窗后再使用此功能');
    }

    // 检查弹窗是否打开
    const checkPopupResult = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const popup = document.querySelector('.jdc-page-overlay._rateListBox_1ygkr_1');
        if (!popup) {
          return { open: false };
        }
        const style = window.getComputedStyle(popup);
        return {
          open: style.display !== 'none',
          visible: style.visibility !== 'hidden' && style.opacity !== '0'
        };
      }
    });

    const popupStatus = checkPopupResult[0].result;
    if (!popupStatus.open || !popupStatus.visible) {
      throw new Error('请先点击商品页面的"全部评价"按钮打开评论弹窗');
    }

    // 滚动并采集评论
    status.textContent = '正在加载评论...';
    const scrollResult = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        async function scrollAndLoadMoreComments(container, maxScrolls = 20) {
          console.log('开始滚动加载评论，目标次数:', maxScrolls);

          // 尝试找到可滚动的内容区域
          let scrollableElement = container;

          // 优先查找真正可滚动的 viewport 元素
          let viewportElement = container.querySelector('[data-viewport-type="window"]');
          if (viewportElement) {
            scrollableElement = viewportElement;
            console.log('找到 viewport 元素');
          } else {
            // 查找其他可能的滚动容器
            const children = container.querySelectorAll('[data-virtuoso-scroller="true"]');
            if (children.length > 0) {
              scrollableElement = children[0];
              console.log('找到 virtuoso-scroller 元素');
            }
          }

          console.log('滚动元素 tagName:', scrollableElement.tagName);
          console.log('滚动元素 className:', scrollableElement.className);
          console.log('滚动元素 scrollHeight:', scrollableElement.scrollHeight);
          console.log('滚动元素 clientHeight:', scrollableElement.clientHeight);
          console.log('滚动元素 offsetHeight:', scrollableElement.offsetHeight);

          // 检查元素是否真的可以滚动
          if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
            console.log('元素不可滚动，查找子元素...');
            // 尝试找到真正可滚动的子元素
            const children = container.querySelectorAll('[data-viewport-type="window"], [data-virtuoso-scroller="true"], ._list_1ygkr_67 > div');
            for (const child of children) {
              if (child.scrollHeight > child.clientHeight) {
                scrollableElement = child;
                console.log('找到可滚动的子元素');
                break;
              }
            }

            // 如果子元素也不可滚动，尝试父元素
            if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
              console.log('子元素也不可滚动，查找父元素...');
              let parent = scrollableElement.parentElement;
              while (parent && parent !== document.body) {
                if (parent.scrollHeight > parent.clientHeight) {
                  scrollableElement = parent;
                  console.log('找到可滚动的父元素, className:', parent.className);
                  break;
                }
                parent = parent.parentElement;
              }
            }
          }

          let currentScroll = 0;
          const stepHeight = 800; // 每次滚动800px，更大胆的步长

          let noNewCommentCount = 0; // 连续没有新评论的次数
          const maxNoNewCommentCount = 5; // 允许连续5次没有新评论
          let lastScrollHeight = scrollableElement.scrollHeight;

          console.log('初始 scrollHeight:', lastScrollHeight, 'clientHeight:', scrollableElement.clientHeight);

          for (let i = 0; i < maxScrolls; i++) {
            const oldCardCount = document.querySelectorAll('.jdc-pc-rate-card').length;
            const oldScrollHeight = scrollableElement.scrollHeight;

            console.log(`第${i + 1}次滚动前，评论数: ${oldCardCount}, 位置: ${currentScroll}, scrollHeight: ${oldScrollHeight}`);

            // 分步滚动，模拟真实用户行为
            currentScroll += stepHeight;
            const maxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
            if (currentScroll > maxScroll) {
              currentScroll = maxScroll;
            }
            scrollableElement.scrollTop = currentScroll;

            console.log('设置 scrollTop:', currentScroll);

            // 触发多种滚动事件以确保加载
            scrollableElement.dispatchEvent(new Event('scroll', { bubbles: true }));
            scrollableElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));

            // 等待加载
            await new Promise(resolve => setTimeout(resolve, 2000));

            const newCardCount = document.querySelectorAll('.jdc-pc-rate-card').length;
            const newScrollHeight = scrollableElement.scrollHeight;

            console.log(`第${i + 1}次滚动后，评论数: ${newCardCount}, scrollHeight: ${newScrollHeight}`);

            // 检查 scrollHeight 是否增加（说明有新内容加载）
            const heightIncreased = newScrollHeight > oldScrollHeight;
            if (heightIncreased) {
              console.log(`内容高度增加: ${oldScrollHeight} -> ${newScrollHeight}`);
              lastScrollHeight = newScrollHeight;
            }

            // 如果没有新评论加载且没有高度增加
            if (newCardCount === oldCardCount && !heightIncreased) {
              noNewCommentCount++;
              console.log(`没有新评论加载 (${noNewCommentCount}/${maxNoNewCommentCount})`);

              // 如果连续多次没有新评论，停止滚动
              if (noNewCommentCount >= maxNoNewCommentCount) {
                console.log('连续多次没有新评论加载，停止滚动');
                break;
              }

              // 检查是否真的到底部了
              const currentMaxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
              if (scrollableElement.scrollTop >= currentMaxScroll - 10) {
                console.log('已滚动到底部，再等待一次确认...');
                await new Promise(resolve => setTimeout(resolve, 3000));
                const finalCount = document.querySelectorAll('.jdc-pc-rate-card').length;
                const finalScrollHeight = scrollableElement.scrollHeight;

                if (finalCount === newCardCount && finalScrollHeight === newScrollHeight) {
                  console.log('确认已到底部，停止滚动');
                  break;
                } else {
                  console.log('底部有新内容加载，继续滚动');
                  noNewCommentCount = 0;
                }
              }
            } else {
              // 有新评论或高度增加，重置计数器
              noNewCommentCount = 0;
            }

            // 如果已达到目标数量，可以提前停止
            if (newCardCount >= 100) {
              console.log('已加载足够评论，停止滚动');
              break;
            }
          }

          console.log('滚动完成，最终评论数:', document.querySelectorAll('.jdc-pc-rate-card').length);
        }

        async function scrapePopupComments() {
          const popup = document.querySelector('.jdc-page-overlay._rateListBox_1ygkr_1');
          if (!popup) return [];

          console.log('找到评论弹窗');

          // 用于存储已采集评论的唯一标识
          const collectedCommentKeys = new Set();
          const allComments = [];

          // 采集单条评论的函数
          function collectComment(card, index) {
            try {
              // 评论者昵称
              const nickEl = card.querySelector('.jdc-pc-rate-card-nick');
              const nickname = nickEl ? nickEl.textContent.trim() : '';

              // 评论内容
              const descEl = card.querySelector('.jdc-pc-rate-card-main-desc');
              const content = descEl ? descEl.textContent.trim() : '';

              if (!content) return null;

              // 评论日期
              const dateEl = card.querySelector('.date.list');
              const date = dateEl ? dateEl.textContent.trim() : '';

              // 评论规格
              const infoEl = card.querySelector('.jdc-pc-rate-card-info .info');
              const spec = infoEl ? infoEl.textContent.trim() : '';

              // 星级（从图标类名判断）
              const starIcon = card.querySelector('.jdc-pc-icon-star-good');
              const starLevel = starIcon ? '好评' : '';

              // 评论图片
              const images = [];
              const mediaItems = card.querySelectorAll('.jd-content-pc-media-list-item');
              mediaItems.forEach(item => {
                const imgEl = item.querySelector('img');
                if (imgEl && imgEl.src && !imgEl.src.includes('wq')) {
                  // 转换为大图URL
                  let imgUrl = imgEl.src;
                  if (imgUrl.includes('s300x300')) {
                    imgUrl = imgUrl.replace('s300x300', 's800x800');
                  }
                  images.push(imgUrl);
                }
              });

              // 是否有追加评论
              const hasAdditional = card.querySelector('[class*="additional"]');
              const hasAdditionalComment = !!hasAdditional;

              // 回复数
              let hasReply = false;
              const replyEl = card.querySelector('.jdc-btn-icon-with-count svg');
              if (replyEl) {
                const countEl = replyEl.closest('.jdc-btn-icon-with-count').querySelector('.jdc-count');
                if (countEl && countEl.textContent.includes('回复')) {
                  hasReply = true;
                }
              }

              // 创建唯一标识（昵称+内容的前50个字符）
              const commentKey = nickname + '|' + content.substring(0, 50);

              return {
                key: commentKey,
                nickname: nickname,
                content: content,
                date: date,
                spec: spec,
                starLevel: starLevel,
                images: images,
                hasAdditionalComment: hasAdditionalComment,
                hasReply: hasReply,
                source: 'popup'
              };
            } catch (e) {
              console.warn('解析评论失败:', e);
              return null;
            }
          }

          // 查找正确的滚动容器 - 优先查找真正可滚动的容器
          let scrollContainer = popup.querySelector('._rateListContainer_1ygkr_45');
          if (!scrollContainer) {
            scrollContainer = popup.querySelector('._list_1ygkr_67');
          }
          if (!scrollContainer) {
            scrollContainer = popup.querySelector('.jdc-pc-rate-list');
          }
          if (!scrollContainer) {
            scrollContainer = popup.querySelector('[data-virtuoso-scroller="true"]');
          }
          if (!scrollContainer) {
            // 如果找不到专门的容器，使用弹窗本身
            scrollContainer = popup;
          }

          console.log('滚动容器 className:', scrollContainer.className);
          console.log('滚动容器 scrollHeight:', scrollContainer.scrollHeight);
          console.log('滚动容器 clientHeight:', scrollContainer.clientHeight);

          // 找到可滚动的元素
          let scrollableElement = scrollContainer;

          // 优先查找真正可滚动的 viewport 元素
          let viewportElement = scrollContainer.querySelector('[data-viewport-type="window"]');
          if (viewportElement) {
            scrollableElement = viewportElement;
            console.log('找到 viewport 元素');
          } else {
            // 查找其他可能的滚动容器
            const children = scrollContainer.querySelectorAll('[data-virtuoso-scroller="true"]');
            if (children.length > 0) {
              scrollableElement = children[0];
              console.log('找到 virtuoso-scroller 元素');
            }
          }

          console.log('滚动元素 tagName:', scrollableElement.tagName);
          console.log('滚动元素 className:', scrollableElement.className);
          console.log('滚动元素 scrollHeight:', scrollableElement.scrollHeight);
          console.log('滚动元素 clientHeight:', scrollableElement.clientHeight);
          console.log('滚动元素 offsetHeight:', scrollableElement.offsetHeight);

          // 检查元素是否真的可以滚动
          if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
            console.log('元素不可滚动，查找子元素...');
            // 尝试找到真正可滚动的子元素
            const children = scrollContainer.querySelectorAll('[data-viewport-type="window"], [data-virtuoso-scroller="true"], ._list_1ygkr_67 > div');
            for (const child of children) {
              if (child.scrollHeight > child.clientHeight) {
                scrollableElement = child;
                console.log('找到可滚动的子元素');
                break;
              }
            }

            // 如果子元素也不可滚动，尝试父元素
            if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
              console.log('子元素也不可滚动，查找父元素...');
              let parent = scrollableElement.parentElement;
              while (parent && parent !== document.body) {
                if (parent.scrollHeight > parent.clientHeight) {
                  scrollableElement = parent;
                  console.log('找到可滚动的父元素, className:', parent.className);
                  break;
                }
                parent = parent.parentElement;
              }
            }
          }

          let currentScroll = 0;
          const stepHeight = 800; // 每次滚动800px
          const maxScrolls = 50; // 增加最大滚动次数

          let noNewCommentCount = 0; // 连续没有新评论的次数
          const maxNoNewCommentCount = 5; // 允许连续5次没有新评论

          console.log('开始滚动并采集评论，目标次数:', maxScrolls);

          for (let i = 0; i < maxScrolls; i++) {
            const oldScrollHeight = scrollableElement.scrollHeight;

            console.log(`第${i + 1}次滚动，位置: ${currentScroll}, scrollHeight: ${oldScrollHeight}`);

            // 分步滚动
            currentScroll += stepHeight;
            const maxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
            if (currentScroll > maxScroll) {
              currentScroll = maxScroll;
            }
            scrollableElement.scrollTop = currentScroll;

            // 触发滚动事件
            scrollableElement.dispatchEvent(new Event('scroll', { bubbles: true }));
            scrollableElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));

            // 等待加载
            await new Promise(resolve => setTimeout(resolve, 2000));

            // 采集当前可见的评论
            const currentCards = popup.querySelectorAll('.jdc-pc-rate-card');
            console.log(`当前可见评论数: ${currentCards.length}`);

            let newCount = 0;
            currentCards.forEach(card => {
              const comment = collectComment(card);
              if (comment && !collectedCommentKeys.has(comment.key)) {
                collectedCommentKeys.add(comment.key);
                allComments.push({ ...comment, index: allComments.length + 1 });
                newCount++;
              }
            });

            const newScrollHeight = scrollableElement.scrollHeight;
            console.log(`第${i + 1}次滚动后，新增 ${newCount} 条评论，累计 ${allComments.length} 条，scrollHeight: ${newScrollHeight}`);

            // 检查是否有新内容加载
            const heightIncreased = newScrollHeight > oldScrollHeight;
            if (heightIncreased) {
              console.log(`内容高度增加: ${oldScrollHeight} -> ${newScrollHeight}`);
            }

            // 如果没有新评论且没有高度增加
            if (newCount === 0 && !heightIncreased) {
              noNewCommentCount++;
              console.log(`没有新评论加载 (${noNewCommentCount}/${maxNoNewCommentCount})`);

              if (noNewCommentCount >= maxNoNewCommentCount) {
                console.log('连续多次没有新评论加载，停止滚动');
                break;
              }

              // 检查是否到底部
              const currentMaxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
              if (scrollableElement.scrollTop >= currentMaxScroll - 10) {
                console.log('已滚动到底部，再等待一次确认...');
                await new Promise(resolve => setTimeout(resolve, 3000));

                // 再次采集
                const finalCards = popup.querySelectorAll('.jdc-pc-rate-card');
                let finalNewCount = 0;
                finalCards.forEach(card => {
                  const comment = collectComment(card);
                  if (comment && !collectedCommentKeys.has(comment.key)) {
                    collectedCommentKeys.add(comment.key);
                    allComments.push({ ...comment, index: allComments.length + 1 });
                    finalNewCount++;
                  }
                });

                if (finalNewCount === 0) {
                  console.log('确认已到底部，停止滚动');
                  break;
                } else {
                  console.log(`底部还有 ${finalNewCount} 条新评论，继续滚动`);
                  noNewCommentCount = 0;
                }
              }
            } else {
              noNewCommentCount = 0;
            }

            // 如果已达到目标数量，可以提前停止
            if (allComments.length >= 100) {
              console.log('已加载足够评论，停止滚动');
              break;
            }
          }

          console.log('滚动完成，总共采集评论数:', allComments.length);

          return allComments;
        }

        return scrapePopupComments();
      }
    });

    const comments = scrollResult[0].result;

    if (comments.length === 0) {
      throw new Error('未采集到评论，请确保评论弹窗已正确加载');
    }

    // 获取当前商品ID（用于关联评论）
    const skuResult = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const skuMatch = window.location.href.match(/\/(\d+)\.html/);
        return skuMatch ? skuMatch[1] : '';
      }
    });

    const currentSku = skuResult[0].result;

    // 获取现有数据
    const dataResult = await chrome.storage.local.get(['collectedProducts']);
    let existingData = dataResult.collectedProducts || [];

    // 查找是否有当前商品的采集数据（支持 id 和 skuId 两种字段）
    let productIndex = existingData.findIndex(p => (p.id || p.skuId) === currentSku);

    if (productIndex === -1) {
      // 没有找到，创建新的商品条目
      const productInfoResult = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // 获取SKU ID
          const urlMatch = window.location.href.match(/\/(\d+)\.html/);
          const skuId = urlMatch ? urlMatch[1] : '';

          // 获取商品标题
          const titleEl = document.querySelector('.sku-title-name') || document.querySelector('.sku-name') || document.querySelector('[class*="title"]');
          const title = titleEl ? titleEl.textContent.trim() : '';

          // 获取优惠价
          let priceEl = document.querySelector('.price-warp .price');
          if (!priceEl) priceEl = document.querySelector('[class*="price-warp"] .price');
          if (!priceEl) priceEl = document.querySelector('.summary-price-wrap .price');
          if (!priceEl) priceEl = document.querySelector('[class*="current-price"]');
          let price = '';
          if (priceEl) {
            const priceMatch = priceEl.textContent.match(/[\d.]+/);
            if (priceMatch) price = '¥' + priceMatch[0];
          }

          // 获取原价
          let originalPriceEl = document.querySelector('.p-price .price');
          if (!originalPriceEl) originalPriceEl = document.querySelector('.p-price.jdPrice .price');
          if (!originalPriceEl) originalPriceEl = document.querySelector('[style*="line-through"]');
          let originalPrice = '';
          if (originalPriceEl) {
            const priceMatch = originalPriceEl.textContent.match(/[\d.]+/);
            if (priceMatch) originalPrice = '¥' + priceMatch[0];
          }

          // 获取店铺
          const shopEl = document.querySelector('.shop-name') || document.querySelector('[class*="shop-name"]');
          const shop = shopEl ? shopEl.textContent.trim() : '';

          return {
            _itemDetail: true,  // 标记为商品详情格式
            skuId: skuId,
            title: title,
            price: price,
            originalPrice: originalPrice,
            link: window.location.href,
            shop: shop,
            comments: []
          };
        }
      });

      const productInfo = productInfoResult[0].result;
      existingData.push(productInfo);
      productIndex = existingData.length - 1;
    }

    // 合并评论（去重）
    const existingComments = existingData[productIndex].comments || [];
    const existingCommentKeys = new Set(existingComments.map(c => c.nickname + '|' + c.content));

    let addedCount = 0;
    comments.forEach(comment => {
      const key = comment.nickname + '|' + comment.content;
      if (!existingCommentKeys.has(key) && comment.content) {
        existingComments.push(comment);
        existingCommentKeys.add(key);
        addedCount++;
      }
    });

    existingData[productIndex].comments = existingComments;

    // 保存到 storage
    await chrome.storage.local.set({ collectedProducts: existingData });

    // 更新UI
    const totalComments = existingData.reduce((sum, p) => sum + (p.comments?.length || 0), 0);
    collectCountEl.textContent = existingData.length;
    exportBtn.disabled = false;

    status.textContent = `成功！采集 ${comments.length} 条评论，新增 ${addedCount} 条。当前商品共 ${existingComments.length} 条评论`;
    status.className = 'status success';

  } catch (error) {
    status.textContent = '采集失败: ' + error.message;
    status.className = 'status error';
    console.error('采集更多评论错误:', error);
    const collectBtn = document.getElementById('collectBtn');
    const collectMoreCommentsBtn = document.getElementById('collectMoreCommentsBtn');
    if (collectBtn) collectBtn.disabled = false;
    if (collectMoreCommentsBtn) collectMoreCommentsBtn.disabled = false;
  }
}

// ============ 搜索页采集（最多50个） ============
console.log('🟡 定义 scrapeSearchProducts 函数...');
function scrapeSearchProducts() {
  const products = [];
  console.log('========== 开始采集京东搜索页商品 ==========');

  // 查找商品元素
  let items = document.querySelectorAll('div.plugin_goodsCardWrapper[data-sku]');

  if (items.length === 0) {
    const allDataSkuDivs = document.querySelectorAll('div[data-sku]');
    const validItems = [];
    allDataSkuDivs.forEach(el => {
      if (el.querySelector('[class*="price"]')) validItems.push(el);
    });
    if (validItems.length > 0) items = validItems;
  }

  if (items.length === 0) {
    items = document.querySelectorAll('li.gl-item');
  }

  if (items.length === 0) {
    const allDataSku = document.querySelectorAll('[data-sku]');
    const validItems = [];
    allDataSku.forEach(el => {
      if (el.querySelector('[class*="price"]') || el.querySelector('[class*="name"]')) {
        validItems.push(el);
      }
    });
    if (validItems.length > 0) items = validItems;
  }

  console.log('找到商品数量:', items.length);
  if (items.length === 0) return products;

  // 最多50个
  const maxItems = Math.min(items.length, 50);

  for (let i = 0; i < maxItems; i++) {
    const item = items[i];
    try {
      const skuId = item.getAttribute('data-sku') || item.getAttribute('data-spu') || '';

      // 标题
      let title = '';
      const titleSelectors = ['[class*="title"]', '[class*="name"]', 'a[title]', '.p-name em', '.p-name a', '.p-name', 'h3', 'h4'];
      for (const selector of titleSelectors) {
        const titleEl = item.querySelector(selector);
        if (titleEl) {
          if (selector === 'a[title]' && titleEl.getAttribute('title')) {
            title = titleEl.getAttribute('title').trim();
            break;
          }
          const text = titleEl.textContent.trim();
          if (text && text.length > 3 && !text.includes('京东') && text.length < 200) {
            title = text;
            break;
          }
        }
      }
      if (!title) {
        const wrapperWithTitle = item.querySelector('[title]');
        if (wrapperWithTitle && wrapperWithTitle.getAttribute('title')) {
          title = wrapperWithTitle.getAttribute('title').trim();
        }
      }

      // 链接
      let link = '';
      const linkSelectors = ['a[href*="item.jd.com"]', 'a[href*="jd.com/"]', 'a'];
      for (const selector of linkSelectors) {
        const linkEl = item.querySelector(selector);
        if (linkEl && linkEl.href && !linkEl.href.includes('chat.jd.com') && !linkEl.href.includes('javascript:')) {
          link = linkEl.href;
          break;
        }
      }
      if (!link && skuId) link = `https://item.jd.com/${skuId}.html`;
      if (link && link.includes('item.jd.com')) {
        const match = link.match(/(\d+)\.html/);
        if (match) link = `https://item.jd.com/${match[1]}.html`;
      }

      // 价格
      let price = '暂无价格';
      const priceSelectors = ['[class*="price"] i', '[class*="price"] .value', '[class*="price"]', '.p-price i', '.p-price'];
      for (const selector of priceSelectors) {
        const priceEl = item.querySelector(selector);
        if (priceEl) {
          const priceMatch = priceEl.textContent.trim().match(/¥?([\d,.]+)/);
          if (priceMatch) {
            price = '¥' + priceMatch[1].replace(',', '');
            break;
          }
        }
      }

      // 图片
      let image = '';
      const imgSelectors = ['img[data-src]', 'img[src*="360buyimg"]', 'img[src*="jd"]', 'img'];
      for (const selector of imgSelectors) {
        const imgEl = item.querySelector(selector);
        if (imgEl) {
          image = imgEl.getAttribute('data-src') || imgEl.getAttribute('data-lazy-img') || imgEl.src || '';
          if (image && !image.startsWith('http')) image = 'https:' + image;
          if (image && image.includes('360buyimg')) break;
        }
      }

      // 自营
      const isSelfOperated = !!item.querySelector('img[alt="自营"]');

      // 店铺
      let shop = '';
      const shopSelectors = ['[class*="shopFloor"] span span', '[class*="shop"] span', '[class*="store"]', '.p-shop a', '.p-shop'];
      for (const selector of shopSelectors) {
        const shopEl = item.querySelector(selector);
        if (shopEl) {
          const shopText = shopEl.textContent.trim();
          if (shopText && shopText.length > 1 && shopText.length < 50 && !shopText.includes('自营')) {
            shop = shopText;
            break;
          }
        }
      }
      if (!shop) shop = isSelfOperated ? '京东自营' : '';

      // 销量
      let sales = 0;
      for (const span of item.querySelectorAll('span')) {
        const text = span.textContent.trim();
        if (text.includes('已售') && text.length < 20) {
          const numMatch = text.match(/([\d.]+)\s*万/);
          sales = numMatch ? Math.floor(parseFloat(numMatch[1]) * 10000) : parseInt(text.match(/(\d+)/)?.[1] || 0);
          break;
        }
      }

      // 标签
      const tags = [];
      if (isSelfOperated) tags.push('自营');
      item.querySelectorAll('[class*="tags"] img[alt]').forEach(imgEl => {
        const alt = imgEl.getAttribute('alt');
        if (alt && alt !== '自营') tags.push(alt);
      });

      if (title || skuId) {
        products.push({
          rank: i + 1,
          skuId: skuId,
          title: title || '(无标题)',
          price: price,
          sales: sales,
          sales15Days: 0,
          sales30Days: 0,
          discount: '',
          goodComments: 0,
          goodRate: '',
          remark: '',
          shop: shop,
          tags: tags.slice(0, 5).join(', '),
          link: link,
          image: image
        });
      }
    } catch (e) {
      console.error('解析商品出错:', e, item);
    }
  }

  console.log('成功解析商品数量:', products.length);
  return products;
}

// ============ 榜单页面采集（最多30个） ============
console.log('🟡 定义 scrapeRankPageProducts 函数...');
async function scrapeRankPageProducts() {
  console.log('========== 开始采集榜单商品 ==========');

  // ===== 内部函数：热卖榜采集 =====
  function scrapeHot() {
    const prods = [];
    console.log('===== 采集热卖榜 =====');
    try {
      const reactData = window.__react_data__;
      if (!reactData || !reactData.pageData || !reactData.pageData.floorList) {
        console.log('__react_data__ 结构不完整');
        return prods;
      }
      const floorList = reactData.pageData.floorList;
      if (!floorList || !floorList.length) return prods;

      let productList = floorList[0]?.providerData?.result?.productList;
      if (!productList || !Array.isArray(productList)) productList = [];
      console.log('热卖榜商品数(原始):', productList.length);

      // 最多30个
      const maxItems = Math.min(productList.length, 30);

      for (let index = 0; index < maxItems; index++) {
        const item = productList[index];
        if (!item) continue;
        try {
          const skuId = item.skuId || item.mainSkuId || '';
          const title = item.name || '';
          const priceObj = item.price || {};
          const purchasePrice = priceObj.purchasePrice || '';
          const jdPrice = priceObj.jdPrice || '';
          const img = item.img || '';
          const link = skuId ? `https://item.jd.com/${skuId}.html` : '';

          // 解析销量数据
          let sales = 0, sales15Days = 0, sales30Days = 0;
          const benefitTags = item.skuBenefitTags;
          if (benefitTags && Array.isArray(benefitTags)) {
            benefitTags.forEach(tag => {
              if (!tag) return;
              const text = tag.text || '';

              // 总销量（如 "300万+人买过"）
              if (text.includes('人买过') || text.includes('人购买')) {
                const m = text.match(/([\d.]+)\s*万/);
                sales = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(text.match(/(\d+)/)?.[1] || 0);
              }

              // 15日销量（如 "15日售出超5000件"）
              if (text.includes('15日')) {
                const cleanText = text.replace(/15日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
                const m = cleanText.match(/([\d.]+)\s*万/);
                sales15Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
              }

              // 30日销量（如 "30日售出超10000件"）
              if (text.includes('30日')) {
                const cleanText = text.replace(/30日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
                const m = cleanText.match(/([\d.]+)\s*万/);
                sales30Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
              }
            });
          }

          const isSelfOperated = item.zyTag === '1';
          const shop = isSelfOperated ? '京东自营' : (item.shopName || item.providerName || '非自营');

          const tags = [];
          if (isSelfOperated) tags.push('自营');
          if (item.skuServiceIconList) item.skuServiceIconList.forEach(i => { if (i && i.name) tags.push(i.name); });
          if (item.skuPromotionTags) item.skuPromotionTags.forEach(t => { if (t && t.text) tags.push(t.text); });

          if (index < 3) {
            console.log(`商品${index + 1}: ${title.substring(0, 20)}, 总销量=${sales}, 15日=${sales15Days}, 30日=${sales30Days}`);
          }

          prods.push({
            rank: item.rankNum || index + 1, skuId, title: title || '(无标题)',
            price: purchasePrice ? `¥${purchasePrice}` : (jdPrice ? `¥${jdPrice}` : '暂无价格'),
            sales, sales15Days, sales30Days, discount: '', goodComments: 0, goodRate: '',
            remark: (sales === 0 && sales15Days === 0 && sales30Days === 0) ? '销量未获取到' : '',
            shop, tags: tags.slice(0, 5).join(', '), link, image: img
          });
        } catch (e) { console.error('解析商品出错:', e); }
      }
    } catch (e) { console.error('热卖榜错误:', e); }
    console.log('热卖榜采集结果:', prods.length);
    return prods;
  }

  // ===== 内部函数：从DOM采集 =====
  function scrapeFromDOM(tabType, hotProductList) {
    const prods = [];
    console.log('===== 从DOM采集:', tabType, '=====');
    const productList = Array.isArray(hotProductList) ? hotProductList : [];
    console.log('React数据用于匹配:', productList.length);

    const allCards = document.querySelectorAll('.rankingCard');
    console.log('找到卡片数:', allCards.length);

    if (allCards.length > 0) {
      console.log('第一个卡片HTML预览:', allCards[0].outerHTML.substring(0, 500));
    }

    // 最多30个
    const maxItems = Math.min(allCards.length, 30);

    for (let i = 0; i < maxItems; i++) {
      const card = allCards[i];
      try {
        // 获取排名
        const rankNumEl = card.querySelector('.text-num');
        const rank = rankNumEl ? parseInt(rankNumEl.textContent.trim()) : i + 1;

        // 获取标题
        let title = '';
        const titleEl = card.querySelector('[class*="sku-title"]') || card.querySelector('[class*="title"]');
        if (titleEl) {
          title = titleEl.textContent.trim();
        }
        if (!title) {
          const allDivs = card.querySelectorAll('div');
          let maxLen = 0;
          allDivs.forEach(div => {
            const text = div.textContent.trim();
            if (text.length > maxLen && text.length < 100 && !text.includes('%') && !text.includes('售出') && !text.includes('买过') && !text.includes('¥')) {
              maxLen = text.length;
              title = text;
            }
          });
        }

        // 获取价格
        let price = '暂无价格';
        const priceEl = card.querySelector('.main-price-int') || card.querySelector('[class*="price"]');
        if (priceEl) {
          const text = priceEl.textContent.trim();
          const numMatch = text.match(/[\d.]+/);
          if (numMatch) price = `¥${numMatch[0]}`;
        }

        // 获取图片
        let image = '';
        const imgEl = card.querySelector('.sku-img') || card.querySelector('[class*="img"]');
        if (imgEl) {
          const bgImage = imgEl.style.backgroundImage || '';
          const m = bgImage.match(/url\(["']?([^"')]+)["']?\)/);
          if (m) {
            image = m[1];
            if (image.startsWith('//')) image = 'https:' + image;
          }
        }

        // 获取skuId - 尝试多种方式
        let skuId = '', link = '';

        // 方式1: 从卡片属性获取
        skuId = card.getAttribute('data-sku') || card.getAttribute('data-skuid') || '';

        // 方式2: 从链接获取
        if (!skuId) {
          const linkEl = card.querySelector('a[href*="item.jd.com"]') || card.querySelector('a[href*="/"]');
          if (linkEl && linkEl.href) {
            const m = linkEl.href.match(/(\d+)\.html/);
            if (m) skuId = m[1];
            link = linkEl.href;
          }
        }

        // 方式3: 从图片URL获取（有时包含skuId）
        if (!skuId && image) {
          const m = image.match(/\/(\d{8,})\//);
          if (m) skuId = m[1];
        }

        // 方式4: 从React数据匹配（作为后备）
        if (!skuId && title && productList.length > 0) {
          const cleanTitle = title.replace(/【[^】]+】/g, '').replace(/\s+/g, ' ').trim();
          const titlePrefix = cleanTitle.substring(0, Math.min(15, cleanTitle.length));

          for (const item of productList) {
            if (!item || !item.name) continue;
            const itemName = item.name.replace(/【[^】]+】/g, '').replace(/\s+/g, ' ').trim();
            if (itemName.includes(titlePrefix) || titlePrefix.includes(itemName.substring(0, 15))) {
              skuId = item.skuId || item.mainSkuId || '';
              if (skuId) break;
            }
          }
        }

        if (skuId && !link) {
          link = `https://item.jd.com/${skuId}.html`;
        }

        // 判断自营
        const zyTag = card.querySelector('.tag.zy') || card.querySelector('[class*="self"]');
        const shop = zyTag ? '京东自营' : '非自营';
        const tags = zyTag ? ['自营'] : [];

        // 根据榜单类型获取不同数据
        let sales = 0, sales15Days = 0, sales30Days = 0;
        let goodRate = '', goodComments = 0, discount = '';

        const text1El = card.querySelector('.text1');
        const text2El = card.querySelector('.text2');
        const t1 = text1El ? text1El.textContent.trim() : '';
        const t2 = text2El ? text2El.textContent.trim() : '';

        if (tabType === 'hot') {
          // 热卖榜：text1="20万+人买过", text2="15日售出超1万件"
          if (t1.includes('人买过') || t1.includes('人购买')) {
            const m = t1.match(/([\d.]+)\s*万/);
            sales = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(t1.match(/(\d+)/)?.[1] || 0);
          }
          if (t2.includes('15日')) {
            const cleanText = t2.replace(/15日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
            const m = cleanText.match(/([\d.]+)\s*万/);
            sales15Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
          }
          // 也检查30日销量
          if (t2.includes('30日')) {
            const cleanText = t2.replace(/30日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
            const m = cleanText.match(/([\d.]+)\s*万/);
            sales30Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
          }
        } else if (tabType === 'praise') {
          // 好评榜：text1="99.1%好评", text2="1万+人买后说好"
          if (t1.includes('%')) {
            const m = t1.match(/([\d.]+)%/);
            if (m) goodRate = m[1] + '%';
          }
          if (t2.includes('人') && (t2.includes('说好') || t2.includes('好评'))) {
            const m = t2.match(/([\d.]+)\s*万/);
            goodComments = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(t2.match(/(\d+)/)?.[1] || 0);
          }
        } else if (tabType === 'discount') {
          // 折扣榜：text1="9.2折", text2="30日售出超300件"
          if (t1.includes('折')) discount = t1;
          else if (t1.includes('火爆')) discount = '火爆抢购中';
          if (t2.includes('30日')) {
            const cleanText = t2.replace(/30日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
            const m = cleanText.match(/([\d.]+)\s*万/);
            sales30Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
          }
        } else if (tabType === 'gold' || tabType === 'repurchase') {
          // 金榜/回购榜：通用处理，尝试解析销量数据
          if (t1.includes('人买过') || t1.includes('人购买')) {
            const m = t1.match(/([\d.]+)\s*万/);
            sales = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(t1.match(/(\d+)/)?.[1] || 0);
          }
          if (t1.includes('%')) {
            const m = t1.match(/([\d.]+)%/);
            if (m) goodRate = m[1] + '%';
          }
          if (t2.includes('15日')) {
            const cleanText = t2.replace(/15日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
            const m = cleanText.match(/([\d.]+)\s*万/);
            sales15Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
          }
          if (t2.includes('30日')) {
            const cleanText = t2.replace(/30日/, '').replace(/售出/, '').replace(/超/, '').replace(/件/, '').trim();
            const m = cleanText.match(/([\d.]+)\s*万/);
            sales30Days = m ? Math.floor(parseFloat(m[1]) * 10000) : parseInt(cleanText.match(/(\d+)/)?.[1] || 0);
          }
        }

        if (i < 3) {
          console.log(`商品${i + 1}: title=${title.substring(0, 20)}, sales=${sales}, sales15Days=${sales15Days}, skuId=${skuId}`);
        }

        prods.push({
          rank, skuId, title: title || '(无标题)', price,
          sales, sales15Days, sales30Days, discount,
          goodComments, goodRate,
          remark: skuId ? '' : '商品ID未匹配到',
          shop, tags: tags.slice(0, 5).join(', '), link, image
        });
      } catch (e) { console.error('解析卡片出错:', e); }
    }

    return prods;
  }

  // ===== 等待数据加载 =====
  function waitForDataLoad(maxWait = 3000) {
    return new Promise(resolve => {
      const startTime = Date.now();
      let lastCardCount = document.querySelectorAll('.rankingCard').length;

      const checkInterval = setInterval(() => {
        const currentCount = document.querySelectorAll('.rankingCard').length;
        const elapsed = Date.now() - startTime;

        // 如果卡片数量变化了，说明数据在加载
        if (currentCount !== lastCardCount) {
          lastCardCount = currentCount;
          // 等待一小段时间确保加载完成
          setTimeout(() => {
            clearInterval(checkInterval);
            console.log('数据加载完成，卡片数:', document.querySelectorAll('.rankingCard').length);
            resolve();
          }, 500);
          return;
        }

        // 超时退出
        if (elapsed >= maxWait) {
          clearInterval(checkInterval);
          console.log('等待超时，继续采集');
          resolve();
        }
      }, 200);
    });
  }

  // ===== 等待数据稳定 =====
  async function waitForDataStable(maxWait = 5000) {
    const startTime = Date.now();
    let lastCardCount = 0;
    let lastFirstCardTitle = '';
    let stableCount = 0;

    while (Date.now() - startTime < maxWait) {
      const cards = document.querySelectorAll('.rankingCard');
      const cardCount = cards.length;
      const firstCardTitle = cards[0] ? cards[0].querySelector('[class*="title"]')?.textContent.trim() : '';

      // 如果卡片数量和第一个卡片标题都没变化，计数稳定
      if (cardCount === lastCardCount && firstCardTitle === lastFirstCardTitle) {
        stableCount++;
        if (stableCount >= 3) { // 连续3次稳定才算真正稳定
          console.log('数据已稳定，卡片数:', cardCount);
          return true;
        }
      } else {
        stableCount = 0;
        console.log('数据变化中... 卡片:', cardCount, '标题:', firstCardTitle?.substring(0, 15));
      }

      lastCardCount = cardCount;
      lastFirstCardTitle = firstCardTitle;
      await new Promise(r => setTimeout(r, 300));
    }

    console.log('等待超时，继续采集');
    return false;
  }

  // ===== 主逻辑 =====
  try {
    const url = window.location.href;
    console.log('当前URL:', url);

    // 检测大页签（分类页签）
    const activeMainTab = document.querySelector('.tab-item.active .text');
    const mainTabText = activeMainTab ? activeMainTab.textContent.trim() : '';
    console.log('当前大页签:', mainTabText);

    // 检测子页签
    const activeSubTab = document.querySelector('.sub_active');
    const subTabText = activeSubTab ? activeSubTab.textContent.trim() : '';
    console.log('当前子页签:', subTabText);

    // 判断榜单类型（子页签优先）
    let tabType = 'hot';
    if (subTabText.includes('热卖') || subTabText.includes('热销')) {
      tabType = 'hot';
    } else if (subTabText.includes('金榜')) {
      tabType = 'gold';
    } else if (subTabText.includes('好评')) {
      tabType = 'praise';
    } else if (subTabText.includes('回购')) {
      tabType = 'repurchase';
    } else if (subTabText.includes('折扣') || subTabText.includes('优惠')) {
      tabType = 'discount';
    }
    console.log('榜单类型:', tabType);

    // 等待数据稳定（无论切换大页签还是子页签都需要等待）
    console.log('等待数据加载...');
    await waitForDataStable(5000);

    // 额外等待确保完全加载
    await new Promise(r => setTimeout(r, 500));

    // 获取React数据（用于匹配skuId和热卖榜数据）
    let hotProductList = [];
    try {
      const reactData = window.__react_data__;
      console.log('__react_data__:', reactData ? '存在' : '不存在');
      if (reactData && reactData.pageData && reactData.pageData.floorList) {
        const floorList = reactData.pageData.floorList;
        if (floorList && floorList.length > 0) {
          const productList = floorList[0]?.providerData?.result?.productList;
          if (productList && Array.isArray(productList)) {
            hotProductList = productList;
            console.log('React数据商品数:', hotProductList.length);
          }
        }
      }
    } catch (e) { console.log('获取React数据出错:', e); }

    const allCards = document.querySelectorAll('.rankingCard');
    console.log('DOM卡片数量:', allCards.length);

    // 如果卡片数量为0，返回错误
    if (allCards.length === 0) {
      return { _debug: '未找到商品卡片，请确认页面已加载完成' };
    }

    let result = [];

    // 所有榜单都优先从DOM采集（因为DOM是用户当前看到的真实内容）
    result = scrapeFromDOM(tabType, hotProductList);

    // 如果DOM采集失败，热卖榜尝试用React数据
    if (result.length === 0 && tabType === 'hot') {
      console.log('DOM采集为空，尝试React数据');
      result = scrapeHot();
    }

    console.log('采集结果:', result.length);
    if (result.length === 0) {
      return { _debug: `结果为空(类型:${tabType}, 卡片:${allCards.length})` };
    }
    return result;

  } catch (e) {
    console.error('榜单采集异常:', e);
    return { _debug: '异常: ' + e.message };
  }
}

// ============ 商品详情页采集 ============
console.log('🟡 定义 scrapeItemDetail 函数...');
async function scrapeItemDetail() {
  console.log('========== 开始采集商品详情 ==========');

  // ==================== 辅助函数 ====================

  // 滚动加载详情图片（避免无限滚动）
  async function scrollToLoadImages() {
    console.log('开始滚动加载详情图片...');
    const startTime = Date.now();

    // 查找售后保障元素作为滚动目标
    const targetElement = document.querySelector('#afterSales-new');

    if (!targetElement) {
      console.log('未找到售后保障元素，滚动到页面底部');
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
      await new Promise(resolve => setTimeout(resolve, 2000));
      return;
    }

    console.log('找到售后保障元素，开始分步滚动');
    let currentScroll = window.pageYOffset;
    const stepHeight = 800;
    const waitTime = 300;

    // 获取目标元素位置
    let targetRect = targetElement.getBoundingClientRect();
    let targetPosition = targetRect.top + window.pageYOffset;

    // 分步滚动
    while (currentScroll < targetPosition - window.innerHeight + 200) {
      currentScroll = Math.min(currentScroll + stepHeight, targetPosition - window.innerHeight + 200);
      window.scrollTo({ top: currentScroll, behavior: 'instant' });
      await new Promise(resolve => setTimeout(resolve, waitTime));

      // 检查目标位置是否变化
      const newRect = targetElement.getBoundingClientRect();
      const newPosition = newRect.top + window.pageYOffset;
      if (Math.abs(newPosition - targetPosition) > 100) {
        targetPosition = newPosition;
      }
    }

    // 最后滚动到目标位置
    targetRect = targetElement.getBoundingClientRect();
    targetPosition = targetRect.top + window.pageYOffset;
    window.scrollTo({ top: targetPosition - 100, behavior: 'instant' });
    await new Promise(resolve => setTimeout(resolve, 1000));

    const finalImgCount = document.querySelectorAll('#detail-main img, .detail-content img, .ssd-module img').length;
    console.log(`滚动完成，耗时: ${Date.now() - startTime}ms, 详情图数量: ${finalImgCount}`);
  }

  // 采集主页评论
  function collectCommentsFromItem() {
    const comments = [];
    const commentRoot = document.querySelector('#comment-root');
    if (commentRoot) {
      const commentItems = commentRoot.querySelectorAll('ul.list > li.item');
      console.log('找到主页评论数:', commentItems.length);

      commentItems.forEach((item, index) => {
        if (comments.length >= 3) return;

        const comment = {
          index: index + 1,
          nickname: item.querySelector('.comment-user .nickname')?.textContent?.trim() || '匿名',
          content: item.querySelector('.info.text-ellipsis-2')?.textContent?.trim() || '',
          source: 'homepage',
          images: []
        };

        const imgTerms = item.querySelectorAll('.imgs .term');
        imgTerms.forEach(term => {
          const img = term.querySelector('img.img');
          if (img && img.src) comment.images.push(img.src);
        });

        if (comment.content) comments.push(comment);
      });
    }
    return comments;
  }

  // 转换图片URL为大图
  function convertToLargeImg(url) {
    if (!url) return '';
    if (url.startsWith('//')) url = 'https:' + url;
    // 转换各种尺寸为大图
    return url
      .replace(/s\d+x\d+/g, 's800x800')
      .replace(/\/n\d+\//g, '/n1/')
      .replace(/\/jfs\/t\d+\//g, '/jfs/t1/');
  }

  // ==================== 主采集逻辑 ====================

  try {
    // 1. 获取基本信息
    const urlMatch = window.location.href.match(/\/(\d+)\.html/);
    const skuId = urlMatch ? urlMatch[1] : '';

    // 清理URL
    let currentUrl = window.location.href;
    const urlCleanMatch = currentUrl.match(/https:\/\/item\.jd\.com\/\d+\.html/);
    if (urlCleanMatch) currentUrl = urlCleanMatch[0];

    // 3. 获取商品标题
    const titleEl = document.querySelector('.sku-title-name') ||
                    document.querySelector('.sku-name') ||
                    document.querySelector('h1');
    const title = titleEl ? titleEl.textContent.trim() : '';

    // 4. 获取店铺名称（多种选择器）
    let shop = '';
    const shopSelectors = [
      { el: '.top-name', attr: 'title' },
      { el: '[class*="shop"] a', attr: 'text' },
      { el: '.name a', attr: 'text' },
      { el: '.shop-name', attr: 'text' },
      { el: '[class*="shop-name"]', attr: 'text' },
      { el: '.vendor', attr: 'text' }
    ];

    for (const selector of shopSelectors) {
      const el = document.querySelector(selector.el);
      if (el) {
        shop = selector.attr === 'title'
          ? (el.getAttribute('title') || el.textContent.trim())
          : el.textContent.trim();
        if (shop) break;
      }
    }

    // 7. 获取商品头图（抓取商品图片区全部头图，不混入详情图）
    const mainImages = new Set();
    const mainImgSelectors = [
      '.spec-list img',
      '.lh li img',
      '.preview-list img',
      '.image-carousel-track .item img.image',
      '.image-carousel-track .item img',
      '.preview-items img',
      '.lb-img-wrap img'
    ];

    mainImgSelectors.forEach(selector => {
      try {
        const imgs = document.querySelectorAll(selector);
        imgs.forEach(img => {
          const src = img.src || img.getAttribute('data-src');
          if (src && !src.includes('placeholder') && !src.includes('loading')) {
            mainImages.add(convertToLargeImg(src));
          }
        });
      } catch (e) { }
    });

    if (mainImages.size === 0) {
      const primaryMainSelectors = [
        '.preview-wrap .jqzoom img',
        '.preview-wrap img#spec-img',
        '#spec-n1 img',
        '.preview-img img',
        '.preview img',
        '.img-hover img',
        '.imgbox img'
      ];

      for (const selector of primaryMainSelectors) {
        try {
          const imgs = document.querySelectorAll(selector);
          for (const img of imgs) {
            const src = img.src || img.getAttribute('data-src');
            if (src && !src.includes('placeholder') && !src.includes('loading')) {
              mainImages.add(convertToLargeImg(src));
              break;
            }
          }
        } catch (e) { }

        if (mainImages.size > 0) break;
      }
    }

    if (mainImages.size === 0) {
      const metaImg = document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
                      document.querySelector('meta[name="og:image"]')?.getAttribute('content') ||
                      '';
      if (metaImg) {
        mainImages.add(convertToLargeImg(metaImg));
      }
    }

    // 5. 获取视频信息
    const videos = [];

    // 查找视频缩略图（带播放图标）
    const videoSelectors = [
      { container: '.image-carousel-track', img: '.item', hasIcon: '.thumbnails-play-icon' },
      { container: '[class*="carousel"]', img: '.item', hasIcon: '[class*="play"]' }
    ];

    videoSelectors.forEach(({ container, img, hasIcon }) => {
      try {
        const track = document.querySelector(container);
        if (track) {
          const items = track.querySelectorAll(img);
          items.forEach((item, index) => {
            const playIcon = item.querySelector(hasIcon);
            const imgEl = item.querySelector('img');
            if (playIcon && imgEl && imgEl.src) {
              videos.push({
                thumbnail: convertToLargeImg(imgEl.src),
                url: '',
                index: index
              });
            }
          });
        }
      } catch (e) { }
    });

    // 获取实际视频URL
    const videoEl = document.querySelector('#tx-video video') ||
                    document.querySelector('video[src]') ||
                    document.querySelector('video source');
    if (videoEl) {
      const videoUrl = videoEl.src || videoEl.getAttribute('data-src');
      if (videoUrl) {
        if (videos.length > 0) {
          videos[0].url = videoUrl;
        } else {
          videos.push({ url: videoUrl, thumbnail: videoEl.poster || '' });
        }
      }
    }

    // 6. 采集评论（包括自动点击"全部评价"）

    // 自动点击"全部评价"按钮并采集评论
    async function autoClickAndCollectAllComments() {
      console.log('========== 尝试自动点击"全部评价"按钮 ==========');

      let allCommentButton = null;

      // 方式1: 查找 .all-btn 元素
      const allBtnElements = document.querySelectorAll('.all-btn');
      for (const el of allBtnElements) {
        const text = el.textContent || '';
        if (text.includes('全部评价') || text.includes('全部评论')) {
          allCommentButton = el;
          console.log('通过.all-btn找到按钮:', text.trim());
          break;
        }
      }

      // 方式2: 通过文本内容查找
      if (!allCommentButton) {
        const allClickableElements = document.querySelectorAll('a, button, span[onclick], div[onclick], li[onclick], [class*="tab"], [class*="Tab"]');
        for (const el of allClickableElements) {
          const text = el.textContent || el.getAttribute('title') || el.getAttribute('aria-label') || '';
          const cleanText = text.trim();
          if (cleanText.includes('全部评价') || cleanText.includes('全部评论') || cleanText === '全部') {
            const parent = el.closest('#comment-root, .comment-box, [class*="comment"], [class*="rate"], [class*="review"]');
            if (parent || cleanText.includes('全部评价') || cleanText.includes('全部评论')) {
              allCommentButton = el;
              console.log('通过文本找到"全部评价"按钮:', cleanText);
              break;
            }
          }
        }
      }

      // 方式3: 通过href查找
      if (!allCommentButton) {
        const allLinks = document.querySelectorAll('a[href]');
        for (const link of allLinks) {
          const href = link.href || '';
          const text = link.textContent || '';
          if ((href.includes('comment') || href.includes('review') || href.includes('rate')) &&
              (text.includes('评价') || text.includes('评论') || text.includes('全部'))) {
            allCommentButton = link;
            console.log('通过href找到按钮:', text);
            break;
          }
        }
      }

      // 方式4: 通过类名查找
      if (!allCommentButton) {
        const selectors = [
          '.comment-more a',
          '.all-comment',
          '.all-comments',
          '[class*="all-comment"]',
          '.comment-summary a'
        ];
        for (const selector of selectors) {
          try {
            const el = document.querySelector(selector);
            if (el) {
              const text = el.textContent || '';
              if (text.includes('全部') || text.includes('评价') || text.includes('评论')) {
                allCommentButton = el;
                console.log('通过选择器找到按钮:', selector, text);
                break;
              }
            }
          } catch (e) { }
        }
      }

      if (!allCommentButton) {
        console.log('未找到"全部评价"按钮，跳过自动采集');
        return [];
      }

      // 点击按钮
      console.log('点击"全部评价"按钮');
      allCommentButton.scrollIntoView({ behavior: 'smooth', block: 'center' });
      await new Promise(resolve => setTimeout(resolve, 500));

      try {
        allCommentButton.click();
        console.log('使用click()方法点击按钮');
      } catch (e) {
        console.log('click()方法失败:', e.message);
        return [];
      }

      // 等待弹窗出现
      console.log('等待弹窗加载...');
      await new Promise(resolve => setTimeout(resolve, 3000));

      // 检查弹窗是否出现
      let maxWait = 15;
      let popupFound = false;
      for (let i = 0; i < maxWait; i++) {
        const popup = document.querySelector('.jdc-page-overlay._rateListBox_1ygkr_1');
        if (popup) {
          const style = window.getComputedStyle(popup);
          if (style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0') {
            popupFound = true;
            console.log('弹窗已出现');
            break;
          }
        }
        await new Promise(resolve => setTimeout(resolve, 500));
      }

      if (!popupFound) {
        console.log('弹窗未出现，跳过自动采集');
        return [];
      }

      // 滚动加载更多评论（使用完整滚动逻辑）
      const rateListBox = document.querySelector('.jdc-page-overlay._rateListBox_1ygkr_1');
      console.log('开始滚动加载评论');

      // 查找可滚动的内容区域
      let scrollableElement = rateListBox.querySelector('._rateListContainer_1ygkr_45') ||
                             rateListBox.querySelector('._list_1ygkr_67') ||
                             rateListBox.querySelector('.jdc-pc-rate-list') ||
                             rateListBox.querySelector('[data-virtuoso-scroller="true"]') ||
                             rateListBox;

      console.log('滚动容器 className:', scrollableElement.className);
      console.log('滚动容器 scrollHeight:', scrollableElement.scrollHeight);
      console.log('滚动容器 clientHeight:', scrollableElement.clientHeight);

      // 查找真正可滚动的元素
      let viewportElement = scrollableElement.querySelector('[data-viewport-type="window"]');
      if (viewportElement) {
        scrollableElement = viewportElement;
        console.log('找到 viewport 元素');
      } else {
        const children = scrollableElement.querySelectorAll('[data-virtuoso-scroller="true"]');
        if (children.length > 0) {
          scrollableElement = children[0];
          console.log('找到 virtuoso-scroller 元素');
        }
      }

      console.log('最终滚动元素 tagName:', scrollableElement.tagName);
      console.log('最终滚动元素 className:', scrollableElement.className);
      console.log('最终滚动元素 scrollHeight:', scrollableElement.scrollHeight);
      console.log('最终滚动元素 clientHeight:', scrollableElement.clientHeight);

      // 检查元素是否真的可以滚动
      if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
        console.log('元素不可滚动，查找子元素...');
        const children = rateListBox.querySelectorAll('[data-viewport-type="window"], [data-virtuoso-scroller="true"], ._list_1ygkr_67 > div');
        for (const child of children) {
          if (child.scrollHeight > child.clientHeight) {
            scrollableElement = child;
            console.log('找到可滚动的子元素');
            break;
          }
        }

        if (scrollableElement.scrollHeight <= scrollableElement.clientHeight) {
          console.log('子元素也不可滚动，查找父元素...');
          let parent = scrollableElement.parentElement;
          while (parent && parent !== document.body) {
            if (parent.scrollHeight > parent.clientHeight) {
              scrollableElement = parent;
              console.log('找到可滚动的父元素');
              break;
            }
            parent = parent.parentElement;
          }
        }
      }

      const maxScrolls = 100;
      let currentScroll = 0;
      const stepHeight = 800;
      let noNewCommentCount = 0;
      const maxNoNewCommentCount = 5;

      // 用于存储已采集评论的唯一标识
      const collectedCommentKeys = new Set();
      const comments = [];

      // 采集单条评论的函数
      function collectComment(card) {
        try {
          const nickname = card.querySelector('.jdc-pc-rate-card-nick')?.textContent?.trim() || '';
          const content = card.querySelector('.jdc-pc-rate-card-main-desc')?.textContent?.trim() || '';

          if (!content) return null;

          // 创建唯一标识
          const commentKey = nickname + '|' + content.substring(0, 50);

          return {
            key: commentKey,
            nickname: nickname,
            content: content,
            date: card.querySelector('.date.list')?.textContent?.trim() || '',
            spec: card.querySelector('.jdc-pc-rate-card-info .info')?.textContent?.trim() || '',
            starLevel: card.querySelector('.jdc-pc-icon-star-good') ? '好评' : '',
            images: [],
            hasAdditionalComment: !!card.querySelector('[class*="additional"]'),
            source: 'auto_popup'
          };
        } catch (e) {
          return null;
        }
      }

      console.log('开始滚动并实时采集评论，目标: 100条评论（最多滚动', maxScrolls, '次）');

      for (let i = 0; i < maxScrolls; i++) {
        const oldCardCount = document.querySelectorAll('.jdc-pc-rate-card').length;
        const oldScrollHeight = scrollableElement.scrollHeight;

        console.log(`第${i + 1}次滚动前，评论数: ${oldCardCount}, 位置: ${currentScroll}, scrollHeight: ${oldScrollHeight}`);

        // 分步滚动
        currentScroll += stepHeight;
        const maxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
        if (currentScroll > maxScroll) currentScroll = maxScroll;
        scrollableElement.scrollTop = currentScroll;

        console.log('设置 scrollTop:', currentScroll);

        // 触发滚动事件
        scrollableElement.dispatchEvent(new Event('scroll', { bubbles: true }));
        scrollableElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true }));

        // 等待加载
        await new Promise(resolve => setTimeout(resolve, 2000));

        const newCardCount = document.querySelectorAll('.jdc-pc-rate-card').length;
        const newScrollHeight = scrollableElement.scrollHeight;

        console.log(`第${i + 1}次滚动后，评论数: ${newCardCount}, scrollHeight: ${newScrollHeight}`);

        // 实时采集当前可见的评论
        const currentCards = document.querySelectorAll('.jdc-pc-rate-card');
        console.log(`当前可见评论数: ${currentCards.length}`);

        let newCount = 0;
        currentCards.forEach(card => {
          const comment = collectComment(card);
          if (comment && !collectedCommentKeys.has(comment.key)) {
            collectedCommentKeys.add(comment.key);

            // 采集评论图片
            const mediaItems = card.querySelectorAll('.jd-content-pc-media-list-item');
            mediaItems.forEach(item => {
              const imgEl = item.querySelector('img');
              if (imgEl && imgEl.src && !imgEl.src.includes('wq')) {
                let imgUrl = imgEl.src;
                if (imgUrl.includes('s300x300')) imgUrl = imgUrl.replace('s300x300', 's800x800');
                comment.images.push(imgUrl);
              }
            });

            comment.index = comments.length + 1;
            comments.push(comment);
            newCount++;
          }
        });

        console.log(`本次新增评论: ${newCount}, 累计采集: ${comments.length}`);

        // 检查 scrollHeight 是否增加
        const heightIncreased = newScrollHeight > oldScrollHeight;
        if (heightIncreased) {
          console.log(`内容高度增加: ${oldScrollHeight} -> ${newScrollHeight}`);
        }

        // 如果没有新评论加载且没有高度增加
        if (newCount === 0 && !heightIncreased) {
          noNewCommentCount++;
          console.log(`没有新评论加载 (${noNewCommentCount}/${maxNoNewCommentCount})`);

          if (noNewCommentCount >= maxNoNewCommentCount) {
            console.log('连续多次没有新评论加载，停止滚动');
            break;
          }

          // 检查是否到底部
          const currentMaxScroll = scrollableElement.scrollHeight - scrollableElement.clientHeight;
          if (scrollableElement.scrollTop >= currentMaxScroll - 10) {
            console.log('已滚动到底部，再等待一次确认...');
            await new Promise(resolve => setTimeout(resolve, 3000));
            const finalCount = document.querySelectorAll('.jdc-pc-rate-card').length;
            const finalScrollHeight = scrollableElement.scrollHeight;

            if (finalCount === newCardCount && finalScrollHeight === newScrollHeight) {
              console.log('确认已到底部，停止滚动');
              break;
            } else {
              console.log('底部有新内容加载，继续滚动');
              noNewCommentCount = 0;
            }
          }
        } else {
          noNewCommentCount = 0;
        }

        // 如果已达到目标数量，可以提前停止
        if (comments.length >= 100) {
          console.log('已采集足够评论，停止滚动');
          break;
        }
      }

      console.log('滚动完成，共采集评论:', comments.length, '条');

      console.log('自动采集评论完成，共采集:', comments.length, '条');

      // 关闭弹窗
      try {
        const closeBtn = rateListBox.querySelector('.jdc-icon-close, [class*="close"]');
        if (closeBtn) {
          closeBtn.click();
          console.log('已关闭评论弹窗');
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      } catch (e) {
        console.log('关闭弹窗失败:', e);
      }

      return comments;
    }

    // 先采集主页评论
    const comments = collectCommentsFromItem();

    // 尝试自动点击"全部评价"采集更多评论
    console.log('尝试自动采集"全部评价"...');
    const autoComments = await autoClickAndCollectAllComments();

    // 合并评论（去重）
    if (autoComments.length > 0) {
      console.log('自动采集到', autoComments.length, '条评论，开始合并...');
      const existingKeys = new Set(comments.map(c => c.nickname + '|' + c.content.substring(0, 50)));
      autoComments.forEach(comment => {
        const key = comment.nickname + '|' + comment.content.substring(0, 50);
        if (!existingKeys.has(key)) {
          comment.index = comments.length + 1;
          comments.push(comment);
          existingKeys.add(key);
        }
      });
      console.log('合并后评论总数:', comments.length);
    }

    // 7. 构建结果
    const result = {
      _itemDetail: true,
      skuId: skuId,
      title: title,
      url: currentUrl,
      link: currentUrl,
      shop: shop,
      mainImages: Array.from(mainImages),
      videos: videos,
      comments: comments.slice(0, 100),
      collectionTime: new Date().toISOString()
    };

    console.log('商品详情采集完成:');
    console.log('- SKU ID:', result.skuId);
    console.log('- 标题:', result.title.substring(0, 50) + '...');
    console.log('- 店铺:', result.shop || '未获取');
    console.log('- 主图数:', result.mainImages.length);
    console.log('- 视频数:', result.videos.length);
    console.log('- 评论数:', result.comments.length);

    return result;

  } catch (e) {
    console.error('商品详情采集异常:', e);
    return { _debug: '异常: ' + e.message + ', 堆栈: ' + e.stack };
  }
}
console.log('🟡 scrapeItemDetail 函数定义完成');

// ============ 导出功能 ============
console.log('🟡 定义 exportToCSV 函数...');
async function getCurrentExportData() {
  const dataResult = await chrome.storage.local.get(['collectedProducts']);
  const storageData = dataResult.collectedProducts || [];
  return storageData.length > 0 ? storageData : collectedData;
}

function downloadExportPayload(payload) {
  ExportUtils.downloadTextFile(payload.content, payload.mimeType, payload.filename);
}

async function exportToExcel() {
  const dataToExport = await getCurrentExportData();
  if (dataToExport.length === 0) {
    alert('没有数据可导出');
    return;
  }

  const payload = ExportUtils.createWorkbookExport(ExportUtils.normalizeItems(dataToExport), {
    filename: `jd_export_detail_${ExportUtils.getTimestamp()}.xls`
  });
  downloadExportPayload(payload);
}

async function exportToCSV() {
  // 从 storage 中获取数据
  const dataResult = await chrome.storage.local.get(['collectedProducts']);
  const storageData = dataResult.collectedProducts || [];

  // 优先使用 storage 中的数据，如果没有则使用内存中的数据
  const dataToExport = storageData.length > 0 ? storageData : collectedData;

  if (dataToExport.length === 0) {
    alert('没有数据可导出');
    return;
  }

  // 检查是否是商品详情数据
  const summaryPayload = ExportUtils.createCsvExport(ExportUtils.normalizeItems(dataToExport), {
    filename: `jd_export_summary_${ExportUtils.getTimestamp()}.csv`
  });
  downloadExportPayload(summaryPayload);
  return;

  const isItemDetail = dataToExport[0] && dataToExport[0]._itemDetail;

  if (isItemDetail) {
    // 商品详情导出
    const item = dataToExport[0];
    const BOM = '\uFEFF';
    const rows = [];

    const escapeCSV = (field) => {
      if (field === null || field === undefined) return '';
      const str = String(field);
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return '"' + str.replace(/"/g, '""') + '"';
      }
      return str;
    };

    // 基本信息
    rows.push('字段,值');
    rows.push(`商品ID,${item.skuId}`);
    rows.push(`商品名称,${escapeCSV(item.title)}`);
    rows.push(`优惠价,${item.price}`);
    rows.push(`原价,${item.originalPrice || '无'}`);
    rows.push(`店铺,${escapeCSV(item.shop)}`);
    rows.push(`商品链接,${item.link}`);

    // 质保期
    rows.push('');
    rows.push(`质保期,${escapeCSV(item.warranty || '未标注')}`);

    // 商品属性
    rows.push('');
    rows.push('=== 商品属性 ===,');
    for (const [key, value] of Object.entries(item.attributes || {})) {
      rows.push(`${escapeCSV(key)},${escapeCSV(value)}`);
    }

    // 售后保障
    rows.push('');
    rows.push('=== 售后保障 ===,');
    (item.afterSales || []).forEach((as, i) => {
      rows.push(`${escapeCSV(as.title)},${escapeCSV(as.content)}`);
    });

    // 主图
    rows.push('');
    rows.push('=== 主图 ===,');
    (item.mainImages || []).forEach((url, i) => {
      rows.push(`主图${i + 1},${url}`);
    });

    // 视频
    rows.push('');
    rows.push('=== 视频 ===,');
    (item.videos || []).forEach((v, i) => {
      rows.push(`视频${i + 1}缩略图,${v.thumbnail || ''}`);
      rows.push(`视频${i + 1}地址,${v.url || ''}`);
    });

    // 详情图片
    rows.push('');
    rows.push('=== 详情图片 ===,');
    (item.detailImages || []).forEach((url, i) => {
      rows.push(`详情图${i + 1},${url}`);
    });

    // 商品评论
    rows.push('');
    rows.push('=== 商品评论 ===,');
    if (item.comments && item.comments.length > 0) {
      item.comments.forEach((comment, i) => {
        rows.push(`评论${i + 1}序号,${comment.index}`);
        rows.push(`评论${i + 1}昵称,${escapeCSV(comment.nickname || '匿名')}`);
        rows.push(`评论${i + 1}内容,${escapeCSV(comment.content)}`);
        if (comment.date) rows.push(`评论${i + 1}日期,${escapeCSV(comment.date)}`);
        if (comment.spec) rows.push(`评论${i + 1}规格,${escapeCSV(comment.spec)}`);
        if (comment.starLevel) rows.push(`评论${i + 1}星级,${escapeCSV(comment.starLevel)}`);
        if (comment.images && comment.images.length > 0) {
          rows.push(`评论${i + 1}图片,${comment.images.join(' | ')}`);
        }
        if (comment.source) rows.push(`评论${i + 1}来源,${comment.source === 'homepage' ? '主页评论' : comment.source === 'popup' ? '全部评价' : '其他'}`);
        rows.push(`评论${i + 1}分割线,---`);
      });
    } else {
      rows.push(`未采集到评论,`);
    }

    const csvContent = BOM + rows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
    const filename = `京东商品详情_${item.skuId}_${timestamp}.csv`;

    chrome.downloads.download({ url, filename, saveAs: true });
    return;
  }

  // 普通商品列表导出
  const BOM = '\uFEFF';
  const headers = ['排名', '商品ID', '商品名称', '价格', '销量', '15日销量', '30日销量', '折扣', '好评数', '好评率', '备注', '店铺', '标签', '商品链接', '图片链接'];
  const keys = ['rank', 'skuId', 'title', 'price', 'sales', 'sales15Days', 'sales30Days', 'discount', 'goodComments', 'goodRate', 'remark', 'shop', 'tags', 'link', 'image'];

  const escapeCSV = (field) => {
    if (field === null || field === undefined) return '';
    const str = String(field);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  };

  const csvRows = [headers.join(',')];
  dataToExport.forEach(product => {
    csvRows.push(keys.map(key => escapeCSV(product[key])).join(','));
  });

  const csvContent = BOM + csvRows.join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
  const filename = `京东商品数据_${timestamp}.csv`;

  chrome.downloads.download({ url, filename, saveAs: true });
}

console.log('🟡 定义 exportToJSON 函数...');
async function exportToJSON() {
  // 从 storage 中获取数据
  const dataResult = await chrome.storage.local.get(['collectedProducts']);
  const storageData = dataResult.collectedProducts || [];

  // 优先使用 storage 中的数据，如果没有则使用内存中的数据
  const dataToExport = storageData.length > 0 ? storageData : collectedData;

  if (dataToExport.length === 0) {
    alert('没有数据可导出');
    return;
  }

  // 检查是否是商品详情数据
  const isItemDetail = dataToExport[0] && dataToExport[0]._itemDetail;

  let filename;
  if (isItemDetail) {
    const item = dataToExport[0];
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
    filename = `京东商品详情_${item.skuId}_${timestamp}.json`;
  } else {
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
    filename = `京东商品数据_${timestamp}.json`;
  }

  const jsonContent = JSON.stringify(dataToExport, null, 2);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);

  chrome.downloads.download({ url, filename, saveAs: true });
}

// ============ 下载图片功能 ============
console.log('🟡 定义 downloadAllImages 函数...');
function sanitizeFilename(value, fallback = 'untitled') {
  const sanitized = String(value || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  return sanitized || fallback;
}

function getTimestampForFilename() {
  return new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
}

function getImageExtension(url) {
  try {
    const pathname = new URL(url).pathname || '';
    const match = pathname.match(/\.([a-zA-Z0-9]+)$/);
    if (match) {
      return match[1].toLowerCase();
    }
  } catch (error) {
    console.warn('解析图片扩展名失败，使用默认 jpg:', url, error);
  }

  return 'jpg';
}

function buildImageDownloadQueue(item) {
  const queue = [];
  const mainImages = Array.isArray(item.mainImages) ? item.mainImages : [];
  const detailImages = Array.isArray(item.detailImages) ? item.detailImages : [];

  mainImages.forEach((url, index) => {
    if (!url) return;
    queue.push({
      kind: '主图',
      url,
      filename: `main-images/main_${String(index + 1).padStart(2, '0')}.${getImageExtension(url)}`
    });
  });

  detailImages.forEach((url, index) => {
    if (!url) return;
    queue.push({
      kind: '详情图',
      url,
      filename: `detail-images/detail_${String(index + 1).padStart(2, '0')}.${getImageExtension(url)}`
    });
  });

  return queue;
}

async function downloadAllImages() {
  // 从 storage 中获取数据
  const dataResult = await chrome.storage.local.get(['collectedProducts']);
  const storageData = dataResult.collectedProducts || [];

  // 优先使用 storage 中的数据，如果没有则使用内存中的数据
  const dataToExport = storageData.length > 0 ? storageData : collectedData;

  if (dataToExport.length === 0) {
    alert('没有数据可下载');
    return;
  }

  const isItemDetail = dataToExport.length === 1 && dataToExport[0] && dataToExport[0]._itemDetail;
  if (!isItemDetail) {
    alert('请先在商品详情页采集数据，再保存主图和详情图到本地');
    return;
  }

  const item = dataToExport[0];
  const timestamp = getTimestampForFilename();

  const allImages = buildImageDownloadQueue(item);

  if (allImages.length === 0) {
    alert('没有图片可下载');
    return;
  }

  const status = document.getElementById('status');
  status.textContent = `准备保存 ${allImages.length} 张图片到本地...`;
  status.className = 'status loading';

  try {
    const skuId = sanitizeFilename(item.skuId || 'unknown-sku', 'unknown-sku');
    const title = sanitizeFilename(item.title || '商品详情', '商品详情');
    const folderName = `jd-product-local/${skuId}_${title}_${timestamp}`;

    const metadataBlob = new Blob([JSON.stringify(item, null, 2)], { type: 'application/json;charset=utf-8;' });
    const metadataUrl = URL.createObjectURL(metadataBlob);
    await chrome.downloads.download({
      url: metadataUrl,
      filename: `${folderName}/product-info.json`,
      saveAs: false,
      conflictAction: 'uniquify'
    });
    setTimeout(() => URL.revokeObjectURL(metadataUrl), 1000);

    let downloadedCount = 0;
    let failedCount = 0;

    for (const imgInfo of allImages) {
      try {
        await chrome.downloads.download({
          url: imgInfo.url,
          filename: `${folderName}/${imgInfo.filename}`,
          saveAs: false,
          conflictAction: 'uniquify'
        });

        downloadedCount++;
        status.textContent = `保存进度: ${downloadedCount + failedCount}/${allImages.length}，成功 ${downloadedCount}，失败 ${failedCount}`;

        await new Promise(r => setTimeout(r, 200));
      } catch (e) {
        failedCount++;
        console.error('下载图片失败:', imgInfo.url, e);
        status.textContent = `保存进度: ${downloadedCount + failedCount}/${allImages.length}，成功 ${downloadedCount}，失败 ${failedCount}`;
      }
    }

    if (failedCount === 0) {
      status.textContent = `已保存到本地下载目录: ${downloadedCount} 张图片 + 商品信息 JSON`;
      status.className = 'status success';
    } else {
      status.textContent = `保存完成: 成功 ${downloadedCount} 张，失败 ${failedCount} 张。目录: ${folderName}`;
      status.className = 'status error';
    }
  } catch (e) {
    status.textContent = '保存失败: ' + e.message;
    status.className = 'status error';
  }
}

// ============ 事件绑定 ============
console.log('🟡 准备进入事件绑定区域...');
console.log('🟢 开始绑定事件监听器...');
document.getElementById('collectBtn').addEventListener('click', collectProducts);
console.log('🟢 collectBtn 已绑定');

// 导出按钮 - 显示模态框
console.log('🟢 绑定 exportBtn...');
document.getElementById('exportBtn').addEventListener('click', () => {
  document.getElementById('exportModal').classList.add('show');
});

// CSV导出
console.log('🟢 绑定 exportCSV...');
document.getElementById('exportExcel').addEventListener('click', async () => {
  document.getElementById('exportModal').classList.remove('show');
  await exportToExcel();
});

document.getElementById('exportCSV').addEventListener('click', async () => {
  document.getElementById('exportModal').classList.remove('show');
  await exportToCSV();
});

// JSON导出
console.log('🟢 绑定 exportJSON...');
document.getElementById('exportJSON').addEventListener('click', async () => {
  document.getElementById('exportModal').classList.remove('show');
  await exportToJSON();
});

// 点击模态框背景关闭
console.log('🟢 绑定 exportModal...');
document.getElementById('exportModal').addEventListener('click', (e) => {
  if (e.target.id === 'exportModal') {
    document.getElementById('exportModal').classList.remove('show');
  }
});

// 关于按钮 - 显示模态框
console.log('🟢 绑定 aboutBtn...');
document.getElementById('aboutBtn').addEventListener('click', () => {
  document.getElementById('aboutModal').classList.add('show');
});

// 关闭关于模态框
console.log('🟢 绑定 closeAbout...');
document.getElementById('closeAbout').addEventListener('click', () => {
  document.getElementById('aboutModal').classList.remove('show');
});

// 点击关于模态框背景关闭
console.log('🟢 绑定 aboutModal...');
document.getElementById('aboutModal').addEventListener('click', (e) => {
  if (e.target.id === 'aboutModal') {
    document.getElementById('aboutModal').classList.remove('show');
  }
});

// 下载图片按钮
console.log('🟢 绑定 downloadImagesBtn...');
document.getElementById('downloadImagesBtn').addEventListener('click', downloadAllImages);

// 采集更多评论按钮
console.log('🟢 绑定 collectMoreCommentsBtn...');
document.getElementById('collectMoreCommentsBtn').addEventListener('click', collectMoreComments);

// 批量采集按钮 - 打开批量采集页面
console.log('🟢 绑定 batchBtn...');
document.getElementById('batchBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('pages/batch.html') });
});

// 设置按钮 - 打开设置页面
console.log('🟢 绑定 settingsBtn...');
document.getElementById('settingsBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('pages/settings.html') });
});

// OCR识别按钮
console.log('🟢 绑定 ocrBtn...');
document.getElementById('ocrBtn').addEventListener('click', performOCR);

/**
 * 执行 OCR 识别
 * 对已采集的商品详情图进行文字识别
 */
async function performOCR() {
  if (collectedData.length === 0) {
    updateStatus('请先采集商品数据', 'error');
    return;
  }

  // 筛选出有详情图的商品
  const productsWithImages = collectedData.filter(item => {
    // 检查是否有 detailImages
    const detailImages = item.detailImages || (item.data && item.data.detailImages);
    return detailImages && detailImages.length > 0;
  });

  if (productsWithImages.length === 0) {
    updateStatus('没有可识别的详情图片', 'error');
    return;
  }

  updateStatus(`正在识别 ${productsWithImages.length} 个商品的详情图...`, 'loading');

  try {
    // 获取 OCR 设置
    const settings = await new Promise((resolve) => {
      chrome.storage.local.get('ocrSettings', (result) => {
        resolve(result.ocrSettings || {});
      });
    });

    if (!settings.apiKey || !settings.secretKey) {
      updateStatus('请先在设置中配置百度 OCR API Key', 'error');
      return;
    }

    // 打开 OCR 结果页面
    const resultTab = await chrome.tabs.create({ url: chrome.runtime.getURL('pages/ocr-result.html') });

    // 发送数据到 OCR 结果页面
    setTimeout(() => {
      chrome.tabs.sendMessage(resultTab.id, {
        type: 'START_OCR',
        products: productsWithImages,
        settings: settings
      });
    }, 1000);

    updateStatus('OCR 识别任务已启动，请在新页面查看进度', 'success');
  } catch (error) {
    console.error('OCR 识别失败:', error);
    updateStatus('OCR 识别失败: ' + error.message, 'error');
  }
}

// 初始化
console.log('🔵 准备调用 checkCurrentTab()...');
async function initializePopupPage() {
  const result = await chrome.storage.local.get(['collectedProducts', 'lastBatchSummary', 'preferredRootFolder']);
  const storedProducts = Array.isArray(result.collectedProducts) ? result.collectedProducts : [];
  const lastBatchSummary = result.lastBatchSummary || null;
  const preferredRootFolder = result.preferredRootFolder || DEFAULT_ROOT_FOLDER;

  collectedData = storedProducts;
  const rootFolderInput = document.getElementById('rootFolderInput');
  if (rootFolderInput) rootFolderInput.value = preferredRootFolder;

  const collectBtn = document.getElementById('collectBtn');
  const collectCountEl = document.getElementById('collectCount');
  const collectMoreCommentsBtn = document.getElementById('collectMoreCommentsBtn');
  const exportBtn = document.getElementById('exportBtn');
  const downloadImagesBtn = document.getElementById('downloadImagesBtn');
  const ocrBtn = document.getElementById('ocrBtn');
  const statusEl = document.getElementById('status');

  if (collectCountEl) collectCountEl.textContent = storedProducts.length;
  if (exportBtn) exportBtn.disabled = storedProducts.length === 0;

  const hasSingleItemDetail = storedProducts.length === 1 && storedProducts[0] && storedProducts[0]._itemDetail;
  const hasDetailImages = hasSingleItemDetail && Array.isArray(storedProducts[0].detailImages) && storedProducts[0].detailImages.length > 0;

  if (downloadImagesBtn) downloadImagesBtn.disabled = !hasSingleItemDetail;
  if (ocrBtn) ocrBtn.disabled = !hasDetailImages;

  const pageParams = new URLSearchParams(window.location.search);
  const isBatchResultView = pageParams.get('view') === 'batch-result';

  if (isBatchResultView && lastBatchSummary && statusEl) {
    if (collectBtn) collectBtn.disabled = true;
    if (collectMoreCommentsBtn) collectMoreCommentsBtn.disabled = true;
    statusEl.textContent = `批量采集完成：成功 ${lastBatchSummary.completed || 0} 条，失败 ${lastBatchSummary.failed || 0} 条。现在可以直接导出 Excel / CSV / JSON。`;
    statusEl.className = 'status success';
    await chrome.storage.local.remove('lastBatchSummary');
    return;
  }

  checkCurrentTab();
}

initializePopupPage().catch((error) => {
  console.error('popup 初始化失败:', error);
});
console.log('🔵 checkCurrentTab() 调用完成');
