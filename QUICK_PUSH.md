
# 快速推送到GitHub

**项目名称：`2dof-camera-gimbal`**

## 完整步骤（复制粘贴即可）

打开终端/命令提示符，进入项目目录：

```bash
cd "d:\文档\trae_solo工作空间\二自由度摄像头云台"
```

### 1. 初始化Git
```bash
git init
```

### 2. 添加所有文件
```bash
git add .
```

### 3. 创建第一次提交
```bash
git commit -m "Initial commit - 2-DOF camera gimbal control system"
```

### 4. 在GitHub上创建仓库后，连接仓库
**替换 YOUR_USERNAME 为你的GitHub用户名！**

```bash
git remote add origin https://github.com/YOUR_USERNAME/2dof-camera-gimbal.git
```

### 5. 推送到GitHub
```bash
git branch -M main
git push -u origin main
```

---

## 验证（重要！）
在 `git add .` 之后，运行：
```bash
git status
```
**确认 `.trae/` 文件夹没有显示在待提交的文件列表中！**

---

## 遇到问题？
查看详细指南：`docs/GITHUB_SETUP.md`
