
# How to Push to GitHub

Follow these steps to push your project to GitHub.

## Step 1: Initialize Git Repository

Open your terminal/command prompt and navigate to your project folder:

```bash
cd "d:\文档\trae_solo工作空间\二自由度摄像头云台"
```

Initialize git repository (if not already done):

```bash
git init
```

## Step 2: Create First Commit

```bash
git add .
git commit -m "Initial commit - 2-DOF camera gimbal control system"
```

## Step 3: Create GitHub Repository

1. Go to https://github.com
2. Log in to your account
3. Click the "+" icon in the top right, select "New repository"
4. Repository name: `2dof-camera-gimbal`
5. Description: "2-DOF camera gimbal control system with auto-tracking features"
6. Keep "Public" or select "Private" as needed
7. **DO NOT** check "Initialize this repository with a README" or .gitignore
8. Click "Create repository"

## Step 4: Connect and Push to GitHub

After creating the repo, GitHub will show you commands similar to these:

```bash
git remote add origin https://github.com/YOUR_USERNAME/2dof-camera-gimbal.git
git branch -M main
git push -u origin main
```

**Replace `YOUR_USERNAME` with your actual GitHub username.**

If you have SSH keys set up, you can also use the SSH URL:

```bash
git remote add origin git@github.com:YOUR_USERNAME/2dof-camera-gimbal.git
```

## Step 5: Verify Files Are Excluded

Before pushing, verify that `.trae/` folder will NOT be pushed:

```bash
git status
```

You should NOT see `.trae/` listed as a file to be committed.

## Full Workflow Summary

```bash
# Initialize
git init

# Add files
git add .

# Commit
git commit -m "Initial commit"
```bash
# Add remote (after creating repo on GitHub)
git remote add origin https://github.com/YOUR_USERNAME/2dof-camera-gimbal.git

# Push to GitHub
git branch -M main
git push -u origin main
```

## Important Notes

✅ **Safe files that will be pushed:**
- All code files (`*.py`)
- Documentation (`*.md`)
- Project structure

❌ **Files that won't be pushed (protected):**
- `.trae/` folder (AI work files)
- `.pycache/` and other temporary files
- `yolov8n.pt` model weights

## Next Steps After Push

Your project is now backed up on GitHub! Next time you make changes you can push them with:

```bash
git add .
git commit -m "Describe your changes"
git push
```
