import { resizeBloggerImage } from './bloggerImages';

/**
 * Blogger's editor emits image markup in many shapes: caption tables, nested
 * `.separator` divs, floats set on the table, the wrapper div, or the <a>, and
 * images dropped inside headings or spans. Styling all of those directly
 * breaks every time a new combination appears. Instead every image is rewritten
 * into one of four shapes, and only those shapes are styled:
 *
 *   figure.post-figure                       a single image (+ optional caption)
 *   div.post-row > figure.post-figure*       images side by side
 *   div.post-float-stack > figure*           floated images stacked in one column
 *   div.post-grid > figure*                  a hand-built <table> of images
 *
 * A figure or float stack may carry .float-left / .float-right.
 */

// Rough rendered widths, used only to build `sizes` so the browser picks a
// sensible srcset candidate. They mirror the limits in PortfolioPost.css.
const COLUMN_WIDTH = 810;
const SINGLE_MAX_HEIGHT = 480;
const FLOAT_MAX_WIDTH = 360;
const FLOAT_MAX_HEIGHT = 400;
const ROW_MAX_HEIGHT = 420;
const SRCSET_WIDTHS = [400, 800, 1200, 1600];

const BLOCKING_TAGS = new Set([
  'IFRAME', 'VIDEO', 'EMBED', 'OBJECT', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
  'UL', 'OL', 'PRE', 'BLOCKQUOTE', 'HR',
]);

// A block placed inside one of these would either be invalid HTML (and get
// re-split by the parser when React injects it) or inherit heading styles.
const HOIST_OUT_OF = new Set([
  'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SPAN', 'B', 'STRONG', 'I', 'EM',
  'U', 'A', 'FONT', 'SUB', 'SUP', 'SMALL',
]);

const isPostBlock = (el) =>
  el.matches('figure.post-figure, .post-row, .post-float-stack, .post-grid');

const readFloat = (el) => {
  const style = el.getAttribute('style') || '';
  const match = style.match(/float:\s*(left|right)/i);
  if (match) return match[1].toLowerCase();
  const align = (el.getAttribute('align') || '').toLowerCase();
  return align === 'left' || align === 'right' ? align : null;
};

const readAspect = (img) => {
  const w = Number(img.getAttribute('data-original-width') || img.getAttribute('width'));
  const h = Number(img.getAttribute('data-original-height') || img.getAttribute('height'));
  return w > 0 && h > 0 ? w / h : null;
};

// Safe to replace wholesale with the figures inside it.
const isImageOnly = (node) => {
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      if (child.textContent.trim()) return false;
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      if (child.matches('figure.post-figure')) continue;
      if (child.matches('.post-grid')) return false;
      if (BLOCKING_TAGS.has(child.tagName)) return false;
      if (!isImageOnly(child)) return false;
    }
  }
  return true;
};

const isEmptyFiller = (node) => {
  if (node.nodeType === Node.TEXT_NODE) return !node.textContent.trim();
  if (node.nodeType !== Node.ELEMENT_NODE) return true;
  if (isPostBlock(node)) return false;
  return !node.querySelector('img, iframe, video, embed, object') && !node.textContent.trim();
};

const createFigure = (doc, img, captionHtml) => {
  const figure = doc.createElement('figure');
  figure.className = 'post-figure';

  const aspect = readAspect(img);
  if (aspect) figure.style.setProperty('--ar', aspect.toFixed(4));

  const anchor = img.closest('a');
  const href = anchor?.getAttribute('href');

  const cleanImg = doc.createElement('img');
  cleanImg.setAttribute('src', img.getAttribute('src'));
  cleanImg.setAttribute('alt', img.getAttribute('alt') || '');
  cleanImg.setAttribute('loading', 'lazy');
  const originalWidth = img.getAttribute('data-original-width');
  if (originalWidth) cleanImg.setAttribute('data-original-width', originalWidth);

  if (href) {
    const link = doc.createElement('a');
    link.setAttribute('href', href);
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer');
    link.appendChild(cleanImg);
    figure.appendChild(link);
  } else {
    figure.appendChild(cleanImg);
  }

  if (captionHtml && captionHtml.replace(/<br\s*\/?>/gi, '').trim()) {
    const caption = doc.createElement('figcaption');
    caption.innerHTML = captionHtml.trim().replace(/^(<br\s*\/?>\s*)+|(\s*<br\s*\/?>)+$/gi, '');
    figure.appendChild(caption);
  }

  return figure;
};

const setFloat = (el, side) => {
  el.classList.remove('float-left', 'float-right');
  if (side) el.classList.add(`float-${side}`);
};

// Blogger's "add caption" produces a one-image table with a .tr-caption cell.
const convertCaptionTables = (doc) => {
  doc.querySelectorAll('table.tr-caption-container').forEach((table) => {
    const img = table.querySelector('img');
    if (!img) return;
    const captionCell = table.querySelector('.tr-caption');
    const figure = createFigure(doc, img, captionCell?.innerHTML);
    const anchor = img.closest('a');
    setFloat(figure, readFloat(table) || (anchor && readFloat(anchor)) || readFloat(img));
    table.replaceWith(figure);
  });
};

const convertImageGrids = (doc) => {
  doc.querySelectorAll('table').forEach((table) => {
    const cells = Array.from(table.querySelectorAll('td, th'));
    if (cells.length === 0) return;
    if (!cells.every((cell) => cell.querySelectorAll('img').length === 1)) return;

    const columns = Math.max(...Array.from(table.rows).map((row) => row.cells.length));
    const grid = doc.createElement('div');
    grid.className = 'post-grid';
    grid.style.setProperty('--cols', String(columns));

    cells.forEach((cell) => {
      const img = cell.querySelector('img');
      const captionSource = cell.cloneNode(true);
      captionSource.querySelectorAll('img').forEach((el) => (el.closest('a') || el).remove());
      captionSource.querySelectorAll('sub, sup, small').forEach((el) => el.replaceWith(...el.childNodes));
      grid.appendChild(createFigure(doc, img, captionSource.innerHTML));
    });

    table.replaceWith(grid);
  });
};

const wrapLooseImages = (doc) => {
  doc.body.querySelectorAll('img').forEach((img) => {
    if (img.closest('figure.post-figure')) return;
    const anchor = img.closest('a');
    const target = anchor && isImageOnly(anchor) ? anchor : img;
    const figure = createFigure(doc, img);
    setFloat(figure, readFloat(img) || (anchor && readFloat(anchor)));
    target.replaceWith(figure);
  });
};

// Blogger floats are set on whichever wrapper the editor happened to touch, so
// look for one anywhere between the figure and the group root.
const floatWithin = (figure, root) => {
  if (figure.classList.contains('float-left')) return 'left';
  if (figure.classList.contains('float-right')) return 'right';
  for (let el = figure.parentElement; el; el = el.parentElement) {
    const side = readFloat(el);
    if (side) return side;
    if (el === root) break;
  }
  return null;
};

const groupFigures = (doc) => {
  const handled = new Set();

  doc.body.querySelectorAll('figure.post-figure').forEach((figure) => {
    if (handled.has(figure) || figure.closest('.post-grid')) return;

    let root = figure;
    while (root.parentElement && root.parentElement !== doc.body && isImageOnly(root.parentElement)) {
      root = root.parentElement;
    }

    const figures = root === figure ? [figure] : Array.from(root.querySelectorAll('figure.post-figure'));
    figures.forEach((f) => handled.add(f));

    const sides = figures.map((f) => floatWithin(f, root));
    const shared = sides.every((s) => s && s === sides[0]) ? sides[0] : null;
    figures.forEach((f) => setFloat(f, null));

    let block;
    if (figures.length === 1) {
      block = figures[0];
      setFloat(block, shared);
    } else if (shared) {
      block = doc.createElement('div');
      block.className = 'post-float-stack';
      setFloat(block, shared);
      block.append(...figures);
    } else {
      block = doc.createElement('div');
      block.className = 'post-row';
      block.append(...figures);
    }

    if (root !== block) root.replaceWith(block);
  });
};

const hoistBlocks = (doc) => {
  doc.body.querySelectorAll('figure.post-figure, .post-row, .post-float-stack, .post-grid').forEach((block) => {
    if (block.parentElement?.closest('.post-row, .post-float-stack, .post-grid')) return;
    while (block.parentElement && block.parentElement !== doc.body && HOIST_OUT_OF.has(block.parentElement.tagName)) {
      block.parentElement.before(block);
    }
  });
};

const floatSide = (el) =>
  el.classList.contains('float-left') ? 'left' : el.classList.contains('float-right') ? 'right' : null;

// Consecutive floats would otherwise sit side by side and crush the text
// column between them, so they are merged into one stacked column.
const mergeAdjacentFloats = (doc) => {
  doc.body.querySelectorAll('figure.post-figure, .post-float-stack').forEach((block) => {
    if (!block.isConnected || block.parentElement?.closest('.post-row, .post-float-stack, .post-grid')) return;
    const side = floatSide(block);
    if (!side) return;

    let stack = block;
    let next = block.nextSibling;
    while (next) {
      if (next.nodeType === Node.ELEMENT_NODE && isPostBlock(next) && floatSide(next) === side) {
        if (stack === block && block.tagName === 'FIGURE') {
          stack = doc.createElement('div');
          stack.className = `post-float-stack float-${side}`;
          block.replaceWith(stack);
          setFloat(block, null);
          stack.appendChild(block);
        }
        const following = next.nextSibling;
        if (next.classList.contains('post-float-stack')) {
          stack.append(...next.children);
          next.remove();
        } else {
          setFloat(next, null);
          stack.appendChild(next);
        }
        next = following;
      } else if (isEmptyFiller(next)) {
        next = next.nextSibling;
      } else {
        break;
      }
    }
  });
};

const renderedWidth = (figure) => {
  const aspect = Number(figure.style.getPropertyValue('--ar')) || 1.5;
  const container = figure.parentElement;
  if (container?.classList.contains('post-grid')) {
    return COLUMN_WIDTH / Number(container.style.getPropertyValue('--cols') || 2);
  }
  if (container?.classList.contains('post-float-stack')) return FLOAT_MAX_WIDTH;
  if (container?.classList.contains('post-row')) {
    return Math.min(COLUMN_WIDTH / container.children.length, ROW_MAX_HEIGHT * aspect);
  }
  if (floatSide(figure)) return Math.min(FLOAT_MAX_WIDTH, FLOAT_MAX_HEIGHT * aspect);
  return Math.min(COLUMN_WIDTH, SINGLE_MAX_HEIGHT * aspect);
};

const applyResponsiveSources = (doc) => {
  doc.body.querySelectorAll('figure.post-figure').forEach((figure) => {
    const img = figure.querySelector('img');
    const src = img.getAttribute('src') || '';
    const originalWidth = Number(img.getAttribute('data-original-width')) || Infinity;
    img.removeAttribute('data-original-width');
    if (!src.includes('blogger.googleusercontent.com')) return;

    const widths = SRCSET_WIDTHS.filter((w) => w < originalWidth);
    if (originalWidth !== Infinity && originalWidth <= SRCSET_WIDTHS.at(-1)) widths.push(originalWidth);
    if (widths.length === 0) widths.push(SRCSET_WIDTHS[0]);

    img.setAttribute('src', resizeBloggerImage(src, `w${widths[Math.min(1, widths.length - 1)]}`));
    img.setAttribute('srcset', widths.map((w) => `${resizeBloggerImage(src, `w${w}`)} ${w}w`).join(', '));
    img.setAttribute('sizes', `(max-width: 768px) 100vw, ${Math.round(renderedWidth(figure))}px`);
  });
};

export function normalizePostImages(doc) {
  convertCaptionTables(doc);
  convertImageGrids(doc);
  wrapLooseImages(doc);
  groupFigures(doc);
  hoistBlocks(doc);
  mergeAdjacentFloats(doc);
  applyResponsiveSources(doc);
}

export default normalizePostImages;
