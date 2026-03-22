(function(global) {
  'use strict';

  function normalizeItems(data) {
    return Array.isArray(data) ? data.map((item) => item?.data || item).filter(Boolean) : [];
  }

  function isItemDetailData(items) {
    return Array.isArray(items) && items.length > 0 && items.every((item) => item && item._itemDetail);
  }

  function getTimestamp() {
    return new Date().toISOString().slice(0, 19).replace(/[:-]/g, '').replace('T', '_');
  }

  function csvEscape(value) {
    const normalized = value === null || value === undefined ? '' : String(value);
    if (/[",\n]/.test(normalized)) {
      return `"${normalized.replace(/"/g, '""')}"`;
    }
    return normalized;
  }

  function xmlEscape(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function sanitizeSheetName(name, fallback) {
    const value = String(name || fallback || 'Sheet')
      .replace(/[\\/*?:[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!value) return 'Sheet';
    return value.slice(0, 31);
  }

  function downloadTextFile(content, mimeType, filename) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    link.style.display = 'none';

    const container = document.body || document.documentElement;
    container.appendChild(link);
    link.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      view: window
    }));

    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 1000);
  }

  function getItemDetailSummaryColumns() {
    return [
      { name: 'SKU ID', get: (item) => item.skuId || '' },
      { name: '商品标题', get: (item) => item.title || '' },
      { name: '价格', get: (item) => item.price || '' },
      { name: '原价', get: (item) => item.originalPrice || '' },
      { name: '店铺', get: (item) => item.shop || '' },
      { name: '商品链接', get: (item) => item.url || item.link || '' },
      { name: '主图数量', get: (item) => Array.isArray(item.mainImages) ? item.mainImages.length : 0 },
      { name: '详情图数量', get: (item) => Array.isArray(item.detailImages) ? item.detailImages.length : 0 },
      { name: '视频数量', get: (item) => Array.isArray(item.videos) ? item.videos.length : 0 },
      { name: '属性数量', get: (item) => item.attributes ? Object.keys(item.attributes).length : 0 },
      { name: '售后数量', get: (item) => Array.isArray(item.afterSales) ? item.afterSales.length : 0 },
      { name: '评论数量', get: (item) => Array.isArray(item.comments) ? item.comments.length : 0 },
      { name: '质保', get: (item) => item.warranty || '' },
      { name: '采集时间', get: (item) => item.collectionTime || '' }
    ];
  }

  function getListSummaryColumns() {
    return [
      { name: '排名', get: (item) => item.rank || '' },
      { name: '商品ID', get: (item) => item.skuId || '' },
      { name: '商品名称', get: (item) => item.title || '' },
      { name: '价格', get: (item) => item.price || '' },
      { name: '销量', get: (item) => item.sales || '' },
      { name: '15日销量', get: (item) => item.sales15Days || '' },
      { name: '30日销量', get: (item) => item.sales30Days || '' },
      { name: '折扣', get: (item) => item.discount || '' },
      { name: '好评数', get: (item) => item.goodComments || '' },
      { name: '好评率', get: (item) => item.goodRate || '' },
      { name: '备注', get: (item) => item.remark || '' },
      { name: '店铺', get: (item) => item.shop || '' },
      { name: '标签', get: (item) => item.tags || '' },
      { name: '商品链接', get: (item) => item.link || item.url || '' },
      { name: '图片链接', get: (item) => item.image || '' }
    ];
  }

  function buildSummaryCsv(items) {
    const columns = isItemDetailData(items) ? getItemDetailSummaryColumns() : getListSummaryColumns();
    const rows = [columns.map((column) => csvEscape(column.name)).join(',')];

    items.forEach((item) => {
      rows.push(columns.map((column) => csvEscape(column.get(item))).join(','));
    });

    return '\uFEFF' + rows.join('\n');
  }

  function stringCell(value, styleId) {
    const style = styleId ? ` ss:StyleID="${styleId}"` : '';
    return `<Cell${style}><Data ss:Type="String">${xmlEscape(value)}</Data></Cell>`;
  }

  function numberCell(value, styleId) {
    const style = styleId ? ` ss:StyleID="${styleId}"` : '';
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      return `<Cell${style}><Data ss:Type="Number">${numeric}</Data></Cell>`;
    }
    return stringCell(value, styleId);
  }

  function sectionRow(title) {
    return `<Row>${stringCell(title, 'section')}</Row>`;
  }

  function sheetFromRows(name, rows) {
    return `<Worksheet ss:Name="${xmlEscape(sanitizeSheetName(name, 'Sheet'))}"><Table>${rows.join('')}</Table></Worksheet>`;
  }

  function buildSummarySheet(items) {
    const columns = isItemDetailData(items) ? getItemDetailSummaryColumns() : getListSummaryColumns();
    const rows = [];

    rows.push(`<Row>${columns.map((column) => stringCell(column.name, 'header')).join('')}</Row>`);
    items.forEach((item) => {
      rows.push(`<Row>${columns.map((column) => {
        const value = column.get(item);
        return typeof value === 'number' ? numberCell(value, 'wrap') : stringCell(value, 'wrap');
      }).join('')}</Row>`);
    });

    return sheetFromRows('汇总', rows);
  }

  function buildDetailWorkbookSheets(items) {
    return items.map((item, index) => {
      const rows = [];

      rows.push(sectionRow('基本信息'));
      rows.push(`<Row>${stringCell('字段', 'header')}${stringCell('内容', 'header')}</Row>`);
      [
        ['SKU ID', item.skuId || ''],
        ['商品标题', item.title || ''],
        ['价格', item.price || ''],
        ['原价', item.originalPrice || ''],
        ['店铺', item.shop || ''],
        ['商品链接', item.url || item.link || ''],
        ['质保', item.warranty || ''],
        ['采集时间', item.collectionTime || '']
      ].forEach(([label, value]) => {
        rows.push(`<Row>${stringCell(label, 'label')}${stringCell(value, 'wrap')}</Row>`);
      });

      rows.push(sectionRow('属性'));
      rows.push(`<Row>${stringCell('属性名', 'header')}${stringCell('属性值', 'header')}</Row>`);
      const attributeEntries = Object.entries(item.attributes || {});
      if (attributeEntries.length === 0) {
        rows.push(`<Row>${stringCell('暂无', 'wrap')}${stringCell('', 'wrap')}</Row>`);
      } else {
        attributeEntries.forEach(([key, value]) => {
          rows.push(`<Row>${stringCell(key, 'label')}${stringCell(value, 'wrap')}</Row>`);
        });
      }

      rows.push(sectionRow('售后'));
      rows.push(`<Row>${stringCell('标题', 'header')}${stringCell('内容', 'header')}</Row>`);
      const afterSales = Array.isArray(item.afterSales) ? item.afterSales : [];
      if (afterSales.length === 0) {
        rows.push(`<Row>${stringCell('暂无', 'wrap')}${stringCell('', 'wrap')}</Row>`);
      } else {
        afterSales.forEach((entry) => {
          rows.push(`<Row>${stringCell(entry.title || '', 'label')}${stringCell(entry.content || '', 'wrap')}</Row>`);
        });
      }

      rows.push(sectionRow('主图'));
      rows.push(`<Row>${stringCell('序号', 'header')}${stringCell('URL', 'header')}</Row>`);
      const mainImages = Array.isArray(item.mainImages) ? item.mainImages : [];
      if (mainImages.length === 0) {
        rows.push(`<Row>${stringCell('暂无', 'wrap')}${stringCell('', 'wrap')}</Row>`);
      } else {
        mainImages.forEach((url, imageIndex) => {
          rows.push(`<Row>${numberCell(imageIndex + 1, 'label')}${stringCell(url, 'wrap')}</Row>`);
        });
      }

      rows.push(sectionRow('详情图'));
      rows.push(`<Row>${stringCell('序号', 'header')}${stringCell('URL', 'header')}</Row>`);
      const detailImages = Array.isArray(item.detailImages) ? item.detailImages : [];
      if (detailImages.length === 0) {
        rows.push(`<Row>${stringCell('暂无', 'wrap')}${stringCell('', 'wrap')}</Row>`);
      } else {
        detailImages.forEach((url, imageIndex) => {
          rows.push(`<Row>${numberCell(imageIndex + 1, 'label')}${stringCell(url, 'wrap')}</Row>`);
        });
      }

      rows.push(sectionRow('视频'));
      rows.push(`<Row>${stringCell('序号', 'header')}${stringCell('缩略图', 'header')}${stringCell('视频地址', 'header')}</Row>`);
      const videos = Array.isArray(item.videos) ? item.videos : [];
      if (videos.length === 0) {
        rows.push(`<Row>${stringCell('暂无', 'wrap')}${stringCell('', 'wrap')}${stringCell('', 'wrap')}</Row>`);
      } else {
        videos.forEach((video, videoIndex) => {
          rows.push(`<Row>${numberCell(videoIndex + 1, 'label')}${stringCell(video.thumbnail || '', 'wrap')}${stringCell(video.url || '', 'wrap')}</Row>`);
        });
      }

      rows.push(sectionRow('评论'));
      rows.push(`<Row>${[
        stringCell('序号', 'header'),
        stringCell('昵称', 'header'),
        stringCell('日期', 'header'),
        stringCell('规格', 'header'),
        stringCell('星级', 'header'),
        stringCell('来源', 'header'),
        stringCell('内容', 'header'),
        stringCell('追评', 'header'),
        stringCell('图片', 'header')
      ].join('')}</Row>`);
      const comments = Array.isArray(item.comments) ? item.comments : [];
      if (comments.length === 0) {
        rows.push(`<Row>${stringCell('暂无评论', 'wrap')}</Row>`);
      } else {
        comments.forEach((comment, commentIndex) => {
          rows.push(`<Row>${[
            numberCell(comment.index || commentIndex + 1, 'label'),
            stringCell(comment.nickname || '匿名', 'wrap'),
            stringCell(comment.date || '', 'wrap'),
            stringCell(comment.spec || '', 'wrap'),
            stringCell(comment.starLevel || '', 'wrap'),
            stringCell(comment.source || '', 'wrap'),
            stringCell(comment.content || '', 'wrap'),
            stringCell(comment.additionalComment || '', 'wrap'),
            stringCell(Array.isArray(comment.images) ? comment.images.join('\n') : '', 'wrap')
          ].join('')}</Row>`);
        });
      }

      const sheetName = item.skuId || item.title || `商品${index + 1}`;
      return sheetFromRows(sheetName, rows);
    });
  }

  function buildListWorkbookSheet(items) {
    return [buildSummarySheet(items)];
  }

  function buildWorkbookXml(items) {
    const sheets = [buildSummarySheet(items)];
    if (isItemDetailData(items)) {
      sheets.push(...buildDetailWorkbookSheets(items));
    }

    return [
      '<?xml version="1.0"?>',
      '<?mso-application progid="Excel.Sheet"?>',
      '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"',
      ' xmlns:o="urn:schemas-microsoft-com:office:office"',
      ' xmlns:x="urn:schemas-microsoft-com:office:excel"',
      ' xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"',
      ' xmlns:html="http://www.w3.org/TR/REC-html40">',
      '<Styles>',
      '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Top"/><Font ss:Size="10"/><Interior/><NumberFormat/><Protection/></Style>',
      '<Style ss:ID="header"><Font ss:Bold="1"/><Interior ss:Color="#FDECEC" ss:Pattern="Solid"/><Borders><Border ss:Position="Bottom" ss:LineStyle="Continuous" ss:Weight="1"/></Borders></Style>',
      '<Style ss:ID="section"><Font ss:Bold="1" ss:Size="11"/><Interior ss:Color="#F6F7FB" ss:Pattern="Solid"/></Style>',
      '<Style ss:ID="label"><Font ss:Bold="1"/><Alignment ss:Vertical="Top"/></Style>',
      '<Style ss:ID="wrap"><Alignment ss:Vertical="Top" ss:WrapText="1"/></Style>',
      '</Styles>',
      sheets.join(''),
      '</Workbook>'
    ].join('');
  }

  function createCsvExport(items, options) {
    const timestamp = getTimestamp();
    return {
      filename: options?.filename || `jd_export_summary_${timestamp}.csv`,
      mimeType: 'text/csv;charset=utf-8;',
      content: buildSummaryCsv(items)
    };
  }

  function createWorkbookExport(items, options) {
    const timestamp = getTimestamp();
    return {
      filename: options?.filename || `jd_export_detail_${timestamp}.xls`,
      mimeType: 'application/vnd.ms-excel;charset=utf-8;',
      content: buildWorkbookXml(items)
    };
  }

  global.ExportUtils = {
    normalizeItems,
    isItemDetailData,
    createCsvExport,
    createWorkbookExport,
    downloadTextFile,
    getTimestamp
  };
})(window);
