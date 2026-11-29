import assert from 'node:assert/strict';
import test from 'node:test';

import { stripHtml } from '../src/strip-html.js';

test('去掉带属性、自闭合的标签和 HTML 注释', () => {
  assert.equal(stripHtml('<p class="lead">Hello</p>'), 'Hello');
  assert.equal(
    stripHtml('<a href="https://example.com?q=a>b">link</a>'),
    'link',
  );
  assert.equal(stripHtml('<img src="cat.png" alt="cat" />caption'), 'caption');
  assert.equal(stripHtml('before<!-- hidden -->after'), 'beforeafter');
  assert.equal(stripHtml('<!-- 多行\n注释 -->kept'), 'kept');
});

test('解码 &amp; &lt; &gt; &quot; &#39; &nbsp;', () => {
  assert.equal(stripHtml('&amp;'), '&');
  assert.equal(stripHtml('&lt;'), '<');
  assert.equal(stripHtml('&gt;'), '>');
  assert.equal(stripHtml('&quot;quoted&quot;'), '"quoted"');
  assert.equal(stripHtml('&#39;'), "'");
  assert.equal(stripHtml('a&nbsp;b'), 'a b');
});

test('连续空白折叠成一个空格并 trim', () => {
  assert.equal(stripHtml('  多个   空格  '), '多个 空格');
  assert.equal(stripHtml('第一行\n\t第二行\r\n第三行'), '第一行 第二行 第三行');
  assert.equal(stripHtml('<p>Hello</p>\n\n  <p>World</p>'), 'Hello World');
});

test('综合用例：混合标签、注释、实体与空白', () => {
  const html = `<article class="post">
    <h1>Tom &amp; Jerry</h1>
    <!-- 一段注释 -->
    <p>They said &quot;hi&quot; &lt;3&nbsp;and left&#39;s go.</p>
    <img src="cat.png" alt="cat" />
  </article>`;

  assert.equal(
    stripHtml(html),
    'Tom & Jerry They said "hi" <3 and left\'s go.',
  );
});
