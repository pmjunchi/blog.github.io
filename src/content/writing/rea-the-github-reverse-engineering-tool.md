---
title: 登顶GitHub的逆向灭霸 REA，值得再看一次
description: 在做新的项目过程中，当然也参考了 GitHub 上一些同样项目的做法。
date: 2026-11-10
readingTime: 约 1 分钟
tags: []
syncedFrom: obsidian
sourceId: 1e7c9f8b3cb9
---

在做新的项目过程中，当然也参考了 GitHub 上一些同样项目的做法。

它做起来其实能解决大部分问题，但是我们去对标同类产品时，很难说能真的完全拆解出来，特别是里面的接口是什么样的，很多时候 GitHub 项目里可能并没有包含这一块。

在这个过程中，可能需要通过 AI 的方式去做很多尝试，才能解决这样的问题。

但是呢，在这个过程中，我就想到了之前特别火的一个项目REA，https://github.com/morluto/rea

那么重新再看一个月先比较火的项目，这个逆向工程对于非商业化软件是非常给力的，基本能拿到大体的逻辑

我们还是看看星标是非常高的。

![PixPin_2026-11-10_23-34-43](/images/writing/rea-the-github-reverse-engineering-tool/PixPin_2026-11-10_23-34-43.png)
整个逻辑路径如下：

![PixPin_2026-11-10_23-36-17](/images/writing/rea-the-github-reverse-engineering-tool/PixPin_2026-11-10_23-36-17.png)

那经过我的实测，我直接拿了一个项目做测试，直接把调用在哪个接口都跑出来了。前面我用grokbot搞了很久都没搞出来，后面用codex搞定了，要是早点用这个项目试试，这个效率会更高。

未来开发者之间的差距，可能不是谁更会使用 AI，而是谁能更快地把一个未知问题，变成一个已知且可验证的问题。

这才是这次实践最有价值的收获。
