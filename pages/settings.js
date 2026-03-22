/**
 * 设置页面脚本
 * 负责设置页面的交互逻辑
 */

// DOM 元素
const elements = {
  apiKey: null,
  secretKey: null,
  saveBtn: null,
  testBtn: null,
  backBtn: null,
  statusBox: null
};

// OCR 服务实例
let ocrService = null;

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', () => {
  initElements();
  initEvents();
  loadSettings();
});

/**
 * 初始化 DOM 元素引用
 */
function initElements() {
  elements.apiKey = document.getElementById('apiKey');
  elements.secretKey = document.getElementById('secretKey');
  elements.saveBtn = document.getElementById('saveBtn');
  elements.testBtn = document.getElementById('testBtn');
  elements.backBtn = document.getElementById('backBtn');
  elements.statusBox = document.getElementById('statusBox');
}

/**
 * 初始化事件监听
 */
function initEvents() {
  elements.saveBtn.addEventListener('click', handleSave);
  elements.testBtn.addEventListener('click', handleTest);
  elements.backBtn.addEventListener('click', handleBack);
}

/**
 * 加载已保存的设置
 */
async function loadSettings() {
  try {
    const settings = await window.Storage.get('ocrSettings') || {};

    if (settings.apiKey) {
      elements.apiKey.value = settings.apiKey;
    }

    if (settings.secretKey) {
      elements.secretKey.value = settings.secretKey;
    }

    // 初始化 OCR 服务
    if (settings.apiKey && settings.secretKey) {
      ocrService = new window.BaiduOCRService();
      ocrService.setCredentials(settings.apiKey, settings.secretKey);
      updateStatus('idle', '已加载保存的设置，可点击「测试连接」验证');
    }
  } catch (error) {
    console.error('加载设置失败', error);
    updateStatus('error', '加载设置失败：' + error.message);
  }
}

/**
 * 保存设置
 */
async function handleSave() {
  const apiKey = elements.apiKey.value.trim();
  const secretKey = elements.secretKey.value.trim();

  if (!apiKey || !secretKey) {
    updateStatus('error', '请填写完整的 API Key 和 Secret Key');
    return;
  }

  try {
    // 保存到存储
    await window.Storage.set({
      ocrSettings: { apiKey, secretKey }
    });

    // 更新 OCR 服务
    if (!ocrService) {
      ocrService = new window.BaiduOCRService();
    }
    ocrService.setCredentials(apiKey, secretKey);

    updateStatus('success', '设置已保存，建议点击「测试连接」验证');
  } catch (error) {
    console.error('保存设置失败', error);
    updateStatus('error', '保存设置失败：' + error.message);
  }
}

/**
 * 测试连接
 */
async function handleTest() {
  const apiKey = elements.apiKey.value.trim();
  const secretKey = elements.secretKey.value.trim();

  if (!apiKey || !secretKey) {
    updateStatus('error', '请先填写 API Key 和 Secret Key');
    return;
  }

  updateStatus('testing', '正在测试连接...');

  try {
    // 创建 OCR 服务实例
    const testService = new window.BaiduOCRService();
    testService.setCredentials(apiKey, secretKey);

    // 测试获取 Token
    const status = await testService.checkStatus();

    if (status.success && status.authenticated) {
      updateStatus('success', '连接成功！API Key 验证通过，可以正常使用 OCR 功能');

      // 保存设置
      await window.Storage.set({
        ocrSettings: { apiKey, secretKey }
      });
    } else {
      updateStatus('error', '连接失败：' + (status.error || '未知错误'));
    }
  } catch (error) {
    console.error('测试连接失败', error);
    updateStatus('error', '连接失败：' + error.message);
  }
}

/**
 * 处理返回
 */
async function handleBack() {
  try {
    const currentTab = await chrome.tabs.getCurrent();
    if (currentTab?.id) {
      await chrome.tabs.remove(currentTab.id);
      return;
    }
  } catch (error) {
    console.warn('关闭设置页失败，尝试 window.close():', error.message);
  }

  window.close();
}

/**
 * 更新状态显示
 */
function updateStatus(type, message) {
  elements.statusBox.className = 'status-box ' + type;
  elements.statusBox.textContent = message;
}
