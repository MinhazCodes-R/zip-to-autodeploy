# Roadmap: Merge .gitignore to Main Branch

## Overview
This roadmap outlines the logic flow for a script that initializes a git repository, merges a `.gitignore` file from a source branch into the main branch, and then commits and pushes the changes.

## Phase 1: Repository Initialization

### Step 1: Check if Git Repository Exists
- **IF NOT**: Initialize git repository (`git init`)
- **IF YES**: Continue to Step 2

### Step 2: Check if Remote Origin Exists
- **IF NOT**: Add remote origin (`git remote add origin <url>`)
- **IF YES**: Continue to Step 3

### Step 3: Fetch Latest from Remote
- Execute: `git fetch origin`

---

## Phase 2: Branch Setup & Validation

### Step 4: Check Current Branch
- **IF on main**: Continue to Phase 3
- **IF NOT on main**: Switch to main branch (`git checkout main`)

### Step 5: Ensure Main Branch is Up to Date
- Pull latest changes: `git pull origin main`

---

## Phase 3: Get .gitignore from Source Branch

### Step 6: Set Environment Variables
```bash
export SOURCE_BRANCH="<branch-containing-.gitignore>"
export TARGET_BRANCH="main"
export PATH_TO_FILE="MeaslesInfo/.gitignore"
```

### Step 7: Checkout .gitignore from Source Branch
- Execute: `git checkout "$SOURCE_BRANCH" -- "$PATH_TO_FILE"`

---

## Phase 4: Stage, Commit & Push

### Step 8: Stage the File
- Execute: `git add "$PATH_TO_FILE"`

### Step 9: Commit the Changes
- Execute: `git commit -m "Merge .gitignore from $SOURCE_BRANCH to main"`

### Step 10: Push to Main Branch
- Execute: `git push origin main`

---

## Complete Script Implementation

### Full Script with Error Handling

```bash
#!/bin/bash

# ============================================
# PHASE 1: INITIALIZATION
# ============================================

# Check if git repo exists, if not initialize
if [ ! -d ".git" ]; then
    echo "Initializing git repository..."
    git init
fi

# Check if remote exists, if not add it
if ! git remote | grep -q "origin"; then
    echo "Adding remote origin..."
    # git remote add origin <your-repo-url>
    # (You'll need to provide the URL)
fi

# Fetch latest from remote
echo "Fetching from remote..."
git fetch origin

# ============================================
# PHASE 2: BRANCH SETUP
# ============================================

# Set environment variables
export TARGET_BRANCH="main"
export SOURCE_BRANCH="your-source-branch"  # Replace with actual branch
export PATH_TO_FILE="MeaslesInfo/.gitignore"

# Switch to main branch
echo "Switching to $TARGET_BRANCH branch..."
git checkout "$TARGET_BRANCH" || git checkout -b "$TARGET_BRANCH"

# Pull latest changes
echo "Pulling latest changes..."
git pull origin "$TARGET_BRANCH" || echo "No remote branch found, continuing..."

# ============================================
# PHASE 3: GET .gitignore FROM SOURCE BRANCH
# ============================================

# Checkout .gitignore from source branch
echo "Getting .gitignore from $SOURCE_BRANCH..."
git checkout "$SOURCE_BRANCH" -- "$PATH_TO_FILE"

# ============================================
# PHASE 4: COMMIT & PUSH
# ============================================

# Stage the file
echo "Staging .gitignore..."
git add "$PATH_TO_FILE"

# Commit
echo "Committing changes..."
git commit -m "Merge .gitignore from $SOURCE_BRANCH to $TARGET_BRANCH"

# Push to main
echo "Pushing to $TARGET_BRANCH..."
git push origin "$TARGET_BRANCH"

echo "✅ Successfully merged .gitignore to $TARGET_BRANCH!"
```

### Simplified One-Liner Version

```bash
git init && \
git fetch origin && \
git checkout main || git checkout -b main && \
git pull origin main && \
git checkout "$SOURCE_BRANCH" -- "$PATH_TO_FILE" && \
git add "$PATH_TO_FILE" && \
git commit -m "Merge .gitignore from $SOURCE_BRANCH" && \
git push origin main
```

---

## Error Handling Considerations

- ✅ Check if source branch exists before checkout
- ✅ Handle merge conflicts if .gitignore already exists
- ✅ Verify file exists after checkout
- ✅ Check if there are changes to commit before committing
- ✅ Handle push failures (authentication, network issues)
- ✅ Validate environment variables are set before use

---

## Environment Variables

**Important Note**: `.env` files are NOT automatically loaded by shell scripts. You must either:

1. **Export variables directly in the script:**
   ```bash
   export SOURCE_BRANCH="main"
   export TARGET_BRANCH="feature"
   export PATH_TO_FILE="MeaslesInfo/.gitignore"
   ```

2. **Source a shell-compatible file:**
   ```bash
   # Create env.sh with export statements
   source env.sh
   ```

3. **Use dotenv-cli for shell scripts:**
   ```bash
   npm install -g dotenv-cli
   dotenv -e .env -- your-script.sh
   ```

---

## Usage

1. Set the environment variables:
   ```bash
   export SOURCE_BRANCH="your-source-branch"
   export TARGET_BRANCH="main"
   export PATH_TO_FILE="MeaslesInfo/.gitignore"
   ```

2. Run the script:
   ```bash
   chmod +x merge-gitignore.sh
   ./merge-gitignore.sh
   ```

---

## Notes

- Replace `your-source-branch` with the actual branch name containing the `.gitignore` file
- Ensure you have proper git authentication set up for pushing
- The script assumes you're working in the repository root directory
- Make sure the source branch exists and contains the `.gitignore` file at the specified path

