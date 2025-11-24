export const runtime = "nodejs";
export const preferredRegion = "auto";
export const dynamic = "force-dynamic";
//this is to not run the edge function (not sure what that is)



import { NextRequest, NextResponse } from "next/server";
import { writeFile } from "fs/promises";
import { exec } from "child_process";
import extract from "extract-zip";

import path from "path";
import fs from "fs";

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

    // Save incoming zip to /tmp
    const buffer = Buffer.from(await file.arrayBuffer());
    const zipPath = `/tmp/${file.name}`;
    
    try {
    await writeFile(zipPath, buffer);
    console.log("📦 Saved uploaded ZIP:", zipPath);
    } catch (writeErr) {
      console.error("Failed to write ZIP file:", writeErr);
      return NextResponse.json({ 
        error: `Failed to save file: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}` 
      }, { status: 500 });
    }

    // ------------------------------------------
    // SET REPO PATH (This MUST be your cloned repo inside container)
    // ------------------------------------------
    const repoPath = "/app/repo";

    // ------------------------------------------
    // 1. ALWAYS PULL LATEST BEFORE ANYTHING (if repo exists and is git repo)
    // ------------------------------------------
    // Ensure repo path exists
    if (!fs.existsSync(repoPath)) {
      console.log("📁 Repo path doesn't exist, creating it");
      fs.mkdirSync(repoPath, { recursive: true });
    }

    const gitDir = path.join(repoPath, ".git");
    if (fs.existsSync(gitDir)) {
      try {
        // Check if remote exists first
        await run("git remote -v", repoPath);
    await run("git pull origin main", repoPath);
    console.log("⬇️ Pulled latest repo");
      } catch (pullErr) {
        const errMsg = pullErr instanceof Error ? pullErr.message : String(pullErr);
        console.warn("⚠️ Git pull failed, continuing anyway:", errMsg);
        // Continue even if pull fails - might be first deploy or no remote configured
      }
    } else {
      console.log("📁 Not a git repo yet, will initialize later");
    }

    // ------------------------------------------
    // 2. Extract ZIP to temporary folder
    // ------------------------------------------
    const extractDir = `/tmp/extracted_${Date.now()}`;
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

    // ------------------------------------------
    // 3. Copy EVERYTHING into repo (except .git folder)
    // ------------------------------------------
    function copyRecursive(src: string, dest: string) {
      // Ensure destination directory exists
      if (!fs.existsSync(dest)) {
        fs.mkdirSync(dest, { recursive: true });
      }

      const entries = fs.readdirSync(src, { withFileTypes: true });

      for (const entry of entries) {
        const srcPath = path.join(src, entry.name);
        const destPath = path.join(dest, entry.name);

        // Skip .git folder from ZIP (in case ZIP contains one)
        if (entry.name === ".git") continue;

        if (entry.isDirectory()) {
          if (!fs.existsSync(destPath)) {
          fs.mkdirSync(destPath, { recursive: true });
          }
          copyRecursive(srcPath, destPath);
        } else {
          // Ensure parent directory exists before copying file
          const destDir = path.dirname(destPath);
          if (!fs.existsSync(destDir)) {
            fs.mkdirSync(destDir, { recursive: true });
          }
          fs.copyFileSync(srcPath, destPath);
        }
      }
    }

    // Ensure repo path exists before copying
    if (!fs.existsSync(repoPath)) {
      fs.mkdirSync(repoPath, { recursive: true });
    }

    copyRecursive(extractDir, repoPath);
    console.log("📁 Copied all extracted files into repo.");

    // ------------------------------------------
    // 4. Setup Git Auth and Repository
    // ------------------------------------------
    // Normalize repo URL - remove https:// if present, ensure .git extension
    let normalizedRepoUrl = repoUrl.trim();
    normalizedRepoUrl = normalizedRepoUrl.replace(/^https?:\/\//, ''); // Remove https://
    normalizedRepoUrl = normalizedRepoUrl.replace(/\.git$/, ''); // Remove .git if present
    normalizedRepoUrl = normalizedRepoUrl + '.git'; // Add .git
    
    // For GitHub personal access tokens, use token as username
    // Format: https://<token>@<repo-url> or https://<username>:<token>@<repo-url>
    const authUrl = `https://${token}@${normalizedRepoUrl}`;
    
    console.log(`🔐 Setting up git authentication for: ${normalizedRepoUrl.replace(token, '***')}`);

    try {
      // Check if git repo is initialized, if not initialize it
      if (!fs.existsSync(path.join(repoPath, ".git"))) {
        console.log("🔧 Initializing git repository...");
        await run("git init", repoPath);
      }
      
      // Set git config (must be done after git init if repo was just created)
      // Use --local flag to ensure it's set for this repo
      console.log("⚙️ Setting git user config...");
      await run(`git config --local user.name "${user}"`, repoPath);
      await run(`git config --local user.email "${email}"`, repoPath);
      
      // Verify config was set
      try {
        const configName = await run("git config --local user.name", repoPath) as string;
        const configEmail = await run("git config --local user.email", repoPath) as string;
        console.log(`✓ Git user configured: ${configName.trim()} <${configEmail.trim()}>`);
      } catch (verifyErr) {
        console.warn("⚠️ Could not verify git config, but continuing...");
      }
      
      // Setup remote - try multiple formats for compatibility
      let remoteConfigured = false;
      
      // Method 1: Set URL if remote exists
      try {
    await run(`git remote set-url origin "${authUrl}"`, repoPath);
        console.log("✓ Remote origin configured (updated existing)");
        remoteConfigured = true;
      } catch {
        // Remote might not exist, add it
        try {
          await run(`git remote add origin "${authUrl}"`, repoPath);
          console.log("✓ Remote origin added");
          remoteConfigured = true;
        } catch (remoteErr) {
          console.error("⚠️ Could not configure remote:", remoteErr);
        }
      }
      
      // Verify remote was set correctly
      if (remoteConfigured) {
        try {
          const remoteUrl = await run("git remote get-url origin", repoPath) as string;
          const maskedUrl = remoteUrl.replace(/:[^@]+@/, ':***@'); // Mask token
          console.log(`✓ Verified remote URL: ${maskedUrl}`);
        } catch {
          console.warn("⚠️ Could not verify remote URL");
        }
      }
    } catch (gitErr) {
      console.error("Git setup failed:", gitErr);
      return NextResponse.json({ 
        error: `Git setup failed: ${gitErr instanceof Error ? gitErr.message : String(gitErr)}` 
      }, { status: 500 });
    }

    // ------------------------------------------
    // 5. Add everything & push
    // ------------------------------------------
    try {
    await run("git add .", repoPath);

      // Check if there are changes to commit
      let hasChanges = false;
      try {
        const statusOutput = await run("git status --porcelain", repoPath) as string;
        hasChanges = statusOutput.trim().length > 0;
      } catch {
        // If status fails, assume no changes
        hasChanges = false;
      }

      // Check if there are any commits yet
      let hasCommits = false;
      try {
        await run("git rev-parse --verify HEAD", repoPath);
        hasCommits = true;
      } catch {
        // No commits yet
        hasCommits = false;
      }

      let committed = false;
      if (hasChanges) {
        // Ensure git config is set before committing (double-check)
        try {
          await run(`git config --local user.name "${user}"`, repoPath);
          await run(`git config --local user.email "${email}"`, repoPath);
        } catch (configErr) {
          console.warn("⚠️ Could not set git config before commit:", configErr);
        }
        
        // Commit changes
        try {
          await run(`git commit -m "Automated deploy"`, repoPath);
          console.log("💾 Committed changes");
          committed = true;
        } catch (commitErr) {
          console.warn("⚠️ Commit failed:", commitErr);
          // Check if it failed because there are no changes (shouldn't happen after status check, but just in case)
          const errMsg = commitErr instanceof Error ? commitErr.message : String(commitErr);
          if (!errMsg.includes("nothing to commit")) {
            // If it failed due to identity, try setting config again and retry
            if (errMsg.includes("Author identity unknown") || errMsg.includes("unable to auto-detect")) {
              console.log("🔄 Retrying commit after ensuring git config...");
              await run(`git config --local user.name "${user}"`, repoPath);
              await run(`git config --local user.email "${email}"`, repoPath);
              await run(`git commit -m "Automated deploy"`, repoPath);
              console.log("💾 Committed changes (after retry)");
              committed = true;
            } else {
              throw commitErr;
            }
          }
        }
      } else {
        console.log("ℹ️ No changes to commit");
      }

      // Only push if there's something to push
      if (!hasCommits && !committed) {
        console.log("ℹ️ No commits to push - repository is empty");
        return NextResponse.json({ 
          error: "No changes to commit and no existing commits. Please ensure files are in the ZIP." 
        }, { status: 400 });
      }

      // Determine which branch to use
      let currentBranch = "main";
      try {
        const branchOutput = await run("git branch --show-current", repoPath) as string;
        currentBranch = branchOutput.trim() || "main";
      } catch {
        // If we can't get branch, try to create one
        try {
          await run("git checkout -b main", repoPath);
          currentBranch = "main";
          console.log("🌿 Created and checked out main branch");
        } catch {
          // Try master if main fails
          try {
            await run("git checkout -b master", repoPath);
            currentBranch = "master";
            console.log("🌿 Created and checked out master branch");
          } catch (branchErr) {
            // Use main as default
            currentBranch = "main";
          }
        }
      }

      // Push to the current branch
      try {
        await run(`git push -u origin ${currentBranch}`, repoPath);
        console.log(`⬆️ Pushed to ${currentBranch}`);
      } catch (pushErr) {
        // Try pushing without -u flag if that fails
        try {
          await run(`git push origin ${currentBranch}`, repoPath);
          console.log(`⬆️ Pushed to ${currentBranch} (without -u)`);
        } catch (finalErr) {
          const errMsg = finalErr instanceof Error ? finalErr.message : String(finalErr);
          
          // Provide helpful error messages for common authentication issues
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
            throw new Error(`Failed to push to ${currentBranch}: ${errMsg}`);
          }
        }
      }
    } catch (gitOpsErr) {
      console.error("Git operations failed:", gitOpsErr);
      return NextResponse.json({ 
        error: `Git operations failed: ${gitOpsErr instanceof Error ? gitOpsErr.message : String(gitOpsErr)}` 
      }, { status: 500 });
    }

    console.log("🚀 Deploy completed successfully.");

    // -------------------------------------------------
    // 6. CLEANUP: Delete zip + extracted directory
    // -------------------------------------------------
    try {
      console.log("🧹 Cleaning up temporary files...");

      // Delete ZIP
      fs.unlinkSync(zipPath);
      console.log(`🗑️ Deleted ZIP: ${zipPath}`);

      // Recursively delete extractDir
      fs.rmSync(extractDir, { recursive: true, force: true });
      console.log(`🗑️ Deleted extracted folder: ${extractDir}`);
    } catch (cleanupErr) {
      console.error("⚠️ Cleanup failed:", cleanupErr);
    }

    return NextResponse.json({ status: "success" });

  } catch (e) {
    console.error("🔥 Deployment Error:", e);
    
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
    
    // Log the full error object for debugging
    console.error("Full error object:", JSON.stringify(e, Object.getOwnPropertyNames(e)));
    
    return NextResponse.json({ 
      error: errorMessage || "Internal server error",
      details: errorDetails 
    }, { status: 500 });
  }
}
