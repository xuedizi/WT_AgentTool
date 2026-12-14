# 商务 KTV 三阶段文档建设 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让团队区分工作区现状、开放前条件、收费前条件，能追溯到具体代码和证据。

**Architecture:** [文档索引](../../README.md)登记 48 个主题，相关主题合并维护。保留历史方案，链接指向现行规格，规则不在多处重复编写。

**Tech Stack:** Markdown、Mermaid、Node.js、SQLite、Git。

**Spec:** [三阶段路线图](../../01-strategy/路线图.md)，依据用户确认的三阶段文档建议。

## Global Constraints

仅整理文档和项目协作约定。保留现有未提交版本变更，不改业务逻辑、不提交、不发布、不接触线上数据或支付。法规适用性、经营决策、真机容量与授权证明交对应责任人评审。

## 交付检查

- [x] 基线：建立现状规格和协作约定，核对内存库字段和关键接口，见[本地报告](../../acceptance/2026-12-13-baseline.md)。
- [x] 开放准备：整理体验、治理、运维和指标，完成本地回归。[放行单](../../09-testing/发布验收.md)中的真机、容量、人工复核和恢复演练仍待执行。
- [x] 收费准备：完成商品、交易和客服提案及[纸面走查](../../06-commerce/订单与对账.md)，没有接入支付或运行沙箱交易。
- [x] 交接：核对 01–48 唯一归属、相对链接、素材数量、变更范围及空白错误。未决事项保留在路线图。
