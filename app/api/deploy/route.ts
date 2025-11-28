export const runtime = "nodejs";
export const preferredRegion = "auto";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { writeFile } from "fs/promises";
import { exec } from "child_process";
import extract from "extract-zip";
import path from "path";
import fs from "fs";

// Configuration constants
const SOURCE_BRANCH = "gitignore"; // Branch containing .gitignore
const TARGET_BRANCH = "main"; // Target branch to merge into
const PATH_TO_GITIGNORE = ".gitignore"; // Path to .gitignore file

// Helper function to safely escape shell arguments
function escapeShellArg(arg: string): string {
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

function run(cmd: string, cwd: string) {
  console.log("▶️ Running:", cmd, "in", cwd);
  return new Promise((resolve, reject) => {
    exec(cmd, { cwd }, (err, stdout, stderr) => {
      if (err) {
        const errorMsg = stderr || err.message || "Unknown error";
        console.error("❌ Shell Error:", errorMsg);
        console.error("❌ Exit Code:", err.code);
        const error = new Error(`Command failed: ${cmd}\nError: ${errorMsg}`);
        (error as any).code = err.code;
        return reject(error);
      }
      if (stdout) {
        console.log("✔️ Shell Output:", stdout);
      }
      resolve(stdout || "");
    });
  });
}

export async function POST(req: NextRequest) {
  const extractDir = `/tmp/extracted_${Date.now()}`;
  const zipPath = path.join('/tmp', `upload_${Date.now()}.zip`);

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    // Validate environment variables
    const token = process.env.GITHUB_TOKEN;
    const user = process.env.GIT_USER;
    const email = process.env.GIT_EMAIL;
    const repoUrl = process.env.REPO_URL;

    if (!token || !user || !email || !repoUrl) {
      const missing = [];
      if (!token) missing.push("GITHUB_TOKEN");
      if (!user) missing.push("GIT_USER");
      if (!email) missing.push("GIT_EMAIL");
      if (!repoUrl) missing.push("REPO_URL");
      return NextResponse.json({ 
        error: `Missing required environment variables: ${missing.join(", ")}` 
      }, { status: 500 });
    }

    // Validate file size (100MB limit)
    const maxSize = 100 * 1024 * 1024;
    if (file.size > maxSize) {
      return NextResponse.json({ 
        error: `File too large. Maximum size is ${maxSize / 1024 / 1024}MB` 
      }, { status: 400 });
    }

    // Save incoming zip to /tmp
    const buffer = Buffer.from(await file.arrayBuffer());
    try {
      await writeFile(zipPath, buffer);
      console.log("📦 Saved uploaded ZIP:", zipPath);
    } catch (writeErr) {
      console.error("Failed to write ZIP file:", writeErr);
      return NextResponse.json({ 
        error: `Failed to save file: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}` 
      }, { status: 500 });
    }

    // Extract ZIP to temporary folder
    if (!fs.existsSync(extractDir)) {
      fs.mkdirSync(extractDir, { recursive: true });
    }

    try {
      await extract(zipPath, { dir: extractDir });
      console.log("📂 Extracted ZIP to:", extractDir);
    } catch (extractErr) {
      console.error("Failed to extract ZIP:", extractErr);
      return NextResponse.json({ 
        error: `Failed to extract ZIP file: ${extractErr instanceof Error ? extractErr.message : String(extractErr)}` 
      }, { status: 500 });
    }

    // Set repository path
    const repoPath = "/repo";

    // Ensure repo path exists before any git operations
    console.log(`📁 Checking if repository directory exists: ${repoPath}`);
    if (!fs.existsSync(repoPath)) {
      console.log("📁 Repository directory doesn't exist, creating it...");
      fs.mkdirSync(repoPath, { recursive: true });
      console.log(`✓ Created repository directory: ${repoPath}`);
    } else {
      console.log(`✓ Repository directory already exists: ${repoPath}`);
    }

    // Verify directory was created successfully
    if (!fs.existsSync(repoPath)) {
      return NextResponse.json({ 
        error: `Failed to create repository directory: ${repoPath}` 
      }, { status: 500 });
    }

    // Normalize repo URL
    let normalizedRepoUrl = repoUrl.trim();
    normalizedRepoUrl = normalizedRepoUrl.replace(/^https?:\/\//, '');
    normalizedRepoUrl = normalizedRepoUrl.replace(/\.git$/, '');
    normalizedRepoUrl = normalizedRepoUrl + '.git';
    const authUrl = `https://${token}@${normalizedRepoUrl}`;
    
    console.log(`🔐 Setting up git authentication for: ${normalizedRepoUrl.replace(token, '***')}`);

    // ============================================
    // PHASE 1: REPOSITORY INITIALIZATION
    // ============================================
    console.log("\n📋 PHASE 1: Repository Initialization");

    try {
      // Step 1: Check if git repository exists, if not initialize
      const gitDir = path.join(repoPath, ".git");
      if (!fs.existsSync(gitDir)) {
        console.log("🔧 Initializing git repository...");
        await run("git init", repoPath);
      } else {
        console.log("✓ Git repository already exists");
      }

      // Set git config
      console.log("⚙️ Setting git user config...");
      await run(`git config --local user.name ${escapeShellArg(user)}`, repoPath);
      await run(`git config --local user.email ${escapeShellArg(email)}`, repoPath);

      // Step 2: Check if remote origin exists, if not add it
      let remoteExists = false;
      try {
        await run("git remote get-url origin", repoPath);
        remoteExists = true;
        console.log("✓ Remote origin already exists");
      } catch {
        console.log("📡 Remote origin does not exist");
      }

      if (!remoteExists) {
        console.log("➕ Adding remote origin...");
        await run(`git remote add origin ${escapeShellArg(authUrl)}`, repoPath);
        console.log("✓ Remote origin added");
      } else {
        // Update remote URL in case it changed
        try {
          await run(`git remote set-url origin ${escapeShellArg(authUrl)}`, repoPath);
          console.log("✓ Remote origin URL updated");
        } catch (updateErr) {
          console.warn("⚠️ Could not update remote URL:", updateErr);
        }
      }

      // Step 3: Fetch latest from remote
      console.log("⬇️ Fetching from remote...");
      try {
        await run("git fetch origin", repoPath);
        console.log("✓ Fetched from remote");
      } catch (fetchErr) {
        const errMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
        console.warn("⚠️ Fetch failed (might be empty repo):", errMsg);
        // Continue even if fetch fails - might be empty repository
      }

    } catch (phase1Err) {
      console.error("❌ Phase 1 failed:", phase1Err);
      return NextResponse.json({ 
        error: `Repository initialization failed: ${phase1Err instanceof Error ? phase1Err.message : String(phase1Err)}` 
      }, { status: 500 });
    }

    // ============================================
    // PHASE 2: BRANCH SETUP & VALIDATION
    // ============================================
    console.log("\n📋 PHASE 2: Branch Setup & Validation");

    try {
      // Step 4: Check current branch, switch to main if needed
      let currentBranch = TARGET_BRANCH;
      try {
        const branchOutput = await run("git branch --show-current", repoPath) as string;
        currentBranch = branchOutput.trim() || TARGET_BRANCH;
        console.log(`📍 Current branch: ${currentBranch}`);
      } catch {
        console.log("⚠️ Could not determine current branch");
      }

      // Step 4: Switch to main branch (or create it)
      if (currentBranch !== TARGET_BRANCH) {
        console.log(`🔄 Switching to ${TARGET_BRANCH} branch...`);
        try {
          // Try to checkout existing branch
          await run(`git checkout ${TARGET_BRANCH}`, repoPath);
          console.log(`✓ Switched to ${TARGET_BRANCH} branch`);
        } catch {
          // Branch doesn't exist, try to create it
          try {
            await run(`git checkout -b ${TARGET_BRANCH}`, repoPath);
            console.log(`✓ Created and switched to ${TARGET_BRANCH} branch`);
          } catch (checkoutErr) {
            // If checkout fails, we might not have any commits yet
            console.warn("⚠️ Could not checkout/create branch (might need commits first):", checkoutErr);
          }
        }
      } else {
        console.log(`✓ Already on ${TARGET_BRANCH} branch`);
      }

      // Step 5: Ensure main branch is up to date (pull latest changes)
      console.log(`⬇️ Pulling latest changes from ${TARGET_BRANCH}...`);
      try {
        await run(`git pull origin ${TARGET_BRANCH}`, repoPath);
        console.log(`✓ Pulled latest changes from ${TARGET_BRANCH}`);
      } catch (pullErr) {
        const errMsg = pullErr instanceof Error ? pullErr.message : String(pullErr);
        console.warn(`⚠️ Pull from ${TARGET_BRANCH} failed (might not exist yet):`, errMsg);
        // Continue even if pull fails - branch might not exist on remote yet
      }

    } catch (phase2Err) {
      console.error("❌ Phase 2 failed:", phase2Err);
      return NextResponse.json({ 
        error: `Branch setup failed: ${phase2Err instanceof Error ? phase2Err.message : String(phase2Err)}` 
      }, { status: 500 });
    }

    // ============================================
    // COPY EXTRACTED FILES TO REPOSITORY
    // ============================================
    console.log("\n📋 Copying extracted files to repository...");

    function copyRecursive(src: string, dest: string) {
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(dest, { recursive: true });
      }

      const entries = fs.readdirSync(src, { withFileTypes: true });

      for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        // Skip .git folder from ZIP
        if (entry.name === ".git") continue;

        if (entry.isDirectory()) {
          if (!fs.existsSync(destPath)) {
            fs.mkdirSync(destPath, { recursive: true });
          }
          copyRecursive(srcPath, destPath);
        } else {
          const destDir = path.dirname(destPath);
          if (!fs.existsSync(destDir)) {
            fs.mkdirSync(destDir, { recursive: true });
          }
          fs.copyFileSync(srcPath, destPath);
        }
      }
    }

    try {
      copyRecursive(extractDir, repoPath);
      console.log("✓ Copied all extracted files into repo");
    } catch (copyErr) {
      console.error("Failed to copy files:", copyErr);
      return NextResponse.json({ 
        error: `Failed to copy files: ${copyErr instanceof Error ? copyErr.message : String(copyErr)}` 
      }, { status: 500 });
    }

    // ============================================
    // PHASE 3: GET .gitignore FROM SOURCE BRANCH
    // ============================================
    console.log(`\n📋 PHASE 3: Get .gitignore from ${SOURCE_BRANCH} branch`);

    try {
      // Step 6 & 7: Checkout .gitignore from source branch
      console.log(`📥 Getting ${PATH_TO_GITIGNORE} from ${SOURCE_BRANCH} branch...`);
      
      try {
        // First, try to fetch the source branch if it exists
        try {
          await run(`git fetch origin ${SOURCE_BRANCH}:${SOURCE_BRANCH}`, repoPath);
          console.log(`✓ Fetched ${SOURCE_BRANCH} branch`);
        } catch (fetchErr) {
          console.warn(`⚠️ Could not fetch ${SOURCE_BRANCH} branch (might not exist):`, fetchErr);
        }

        // Checkout .gitignore from source branch
        await run(`git checkout ${escapeShellArg(SOURCE_BRANCH)} -- ${escapeShellArg(PATH_TO_GITIGNORE)}`, repoPath);
        
        // Verify file was checked out
        const gitignorePath = path.join(repoPath, PATH_TO_GITIGNORE);
        if (fs.existsSync(gitignorePath)) {
          console.log(`✓ Successfully retrieved ${PATH_TO_GITIGNORE} from ${SOURCE_BRANCH} branch`);
        } else {
          console.warn(`⚠️ ${PATH_TO_GITIGNORE} file not found after checkout`);
        }
      } catch (checkoutErr) {
        const errMsg = checkoutErr instanceof Error ? checkoutErr.message : String(checkoutErr);
        console.warn(`⚠️ Could not checkout ${PATH_TO_GITIGNORE} from ${SOURCE_BRANCH} branch:`, errMsg);
        console.log("ℹ️ Continuing without .gitignore from source branch...");
        // Continue even if .gitignore checkout fails - might not exist or branch doesn't exist
      }

    } catch (phase3Err) {
      console.error("❌ Phase 3 failed:", phase3Err);
      // Don't fail the entire deployment if .gitignore checkout fails
      console.warn("⚠️ Continuing deployment despite .gitignore checkout failure");
    }

    // ============================================
    // PHASE 4: STAGE, COMMIT & PUSH
    // ============================================
    console.log("\n📋 PHASE 4: Stage, Commit & Push");

    try {
      // Step 8: Stage the files (including .gitignore and all extracted files)
      console.log("📝 Staging all files...");
      await run("git add .", repoPath);
      console.log("✓ Files staged");

      // Check if there are changes to commit
      let hasChanges = false;
      try {
        const statusOutput = await run("git status --porcelain", repoPath) as string;
        hasChanges = statusOutput.trim().length > 0;
        if (hasChanges) {
          console.log("📋 Changes detected:", statusOutput.trim().split('\n').length, "file(s)");
        }
      } catch {
        hasChanges = false;
      }

      // Check if there are any commits yet
      let hasCommits = false;
      try {
        await run("git rev-parse --verify HEAD", repoPath);
        hasCommits = true;
      } catch {
        hasCommits = false;
      }

      // Step 9: Commit the changes
      if (hasChanges) {
        const commitMessage = `Automated deploy: Merge files and ${PATH_TO_GITIGNORE} from ${SOURCE_BRANCH} to ${TARGET_BRANCH}`;
        console.log(`💾 Committing changes: ${commitMessage}`);
        
        try {
          await run(`git commit -m ${escapeShellArg(commitMessage)}`, repoPath);
          console.log("✓ Changes committed");
        } catch (commitErr) {
          const errMsg = commitErr instanceof Error ? commitErr.message : String(commitErr);
          if (!errMsg.includes("nothing to commit")) {
            // Retry if it's an identity issue
            if (errMsg.includes("Author identity unknown") || errMsg.includes("unable to auto-detect")) {
              console.log("🔄 Retrying commit after ensuring git config...");
              await run(`git config --local user.name ${escapeShellArg(user)}`, repoPath);
              await run(`git config --local user.email ${escapeShellArg(email)}`, repoPath);
              await run(`git commit -m ${escapeShellArg(commitMessage)}`, repoPath);
              console.log("✓ Changes committed (after retry)");
            } else {
              throw commitErr;
            }
          } else {
            console.log("ℹ️ No changes to commit");
          }
        }
      } else {
        console.log("ℹ️ No changes to commit");
      }

      // Only push if there's something to push
      if (!hasCommits && !hasChanges) {
        try {
          await run("git rev-parse --verify HEAD", repoPath);
          // If we get here, there's a commit
        } catch {
          return NextResponse.json({ 
            error: "No changes to commit and no existing commits. Please ensure files are in the ZIP." 
          }, { status: 400 });
        }
      }

      // Step 10: Push to main branch
      console.log(`⬆️ Pushing to ${TARGET_BRANCH} branch...`);
      try {
        await run(`git push -u origin ${TARGET_BRANCH}`, repoPath);
        console.log(`✓ Successfully pushed to ${TARGET_BRANCH}`);
      } catch (pushErr) {
        // Try pushing without -u flag
        try {
          await run(`git push origin ${TARGET_BRANCH}`, repoPath);
          console.log(`✓ Successfully pushed to ${TARGET_BRANCH} (without -u)`);
        } catch (finalErr) {
          const errMsg = finalErr instanceof Error ? finalErr.message : String(finalErr);
          
          if (errMsg.includes("403") || errMsg.includes("Permission denied")) {
            throw new Error(
              `GitHub authentication failed (403 Permission Denied). ` +
              `Please check: 1) Your GITHUB_TOKEN is valid and not expired, ` +
              `2) The token has 'repo' permissions, ` +
              `3) The token belongs to a user with write access to the repository. ` +
              `Original error: ${errMsg}`
            );
          } else if (errMsg.includes("401") || errMsg.includes("Unauthorized")) {
            throw new Error(
              `GitHub authentication failed (401 Unauthorized). ` +
              `Your GITHUB_TOKEN may be invalid or expired. ` +
              `Please generate a new Personal Access Token with 'repo' scope. ` +
              `Original error: ${errMsg}`
            );
          } else {
            throw new Error(`Failed to push to ${TARGET_BRANCH}: ${errMsg}`);
          }
        }
      }

    } catch (phase4Err) {
      console.error("❌ Phase 4 failed:", phase4Err);
      return NextResponse.json({ 
        error: `Commit and push failed: ${phase4Err instanceof Error ? phase4Err.message : String(phase4Err)}` 
      }, { status: 500 });
    }

    console.log("\n🚀 Deployment completed successfully!");

    // Cleanup: Delete zip + extracted directory
    try {
      console.log("🧹 Cleaning up temporary files...");
      if (fs.existsSync(zipPath)) {
        fs.unlinkSync(zipPath);
        console.log(`🗑️ Deleted ZIP: ${zipPath}`);
      }
      if (fs.existsSync(extractDir)) {
        fs.rmSync(extractDir, { recursive: true, force: true });
        console.log(`🗑️ Deleted extracted folder: ${extractDir}`);
      }
    } catch (cleanupErr) {
      console.error("⚠️ Cleanup failed:", cleanupErr);
    }

    return NextResponse.json({ 
      status: "success",
      message: `Successfully deployed to ${TARGET_BRANCH} branch with .gitignore from ${SOURCE_BRANCH} branch`
    });

  } catch (e) {
    console.error("🔥 Deployment Error:", e);
    
    // Cleanup on error
    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
      if (fs.existsSync(extractDir)) fs.rmSync(extractDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      console.error("⚠️ Cleanup on error failed:", cleanupErr);
    }
    
    let errorMessage = "Unknown error occurred";
    let errorDetails = undefined;
    
    if (e instanceof Error) {
      errorMessage = e.message || errorMessage;
      errorDetails = e.stack;
      console.error("Error message:", errorMessage);
      if (errorDetails) {
        console.error("Error stack:", errorDetails);
      }
    } else if (typeof e === "string") {
      errorMessage = e || errorMessage;
    } else {
      errorMessage = String(e) || errorMessage;
    }
    
    console.error("Full error object:", JSON.stringify(e, Object.getOwnPropertyNames(e)));
    
    return NextResponse.json({ 
      error: errorMessage || "Internal server error",
      details: errorDetails 
    }, { status: 500 });
  }
}
