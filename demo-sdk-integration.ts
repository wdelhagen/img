#!/usr/bin/env ts-node
/**
 * SDK Integration Demo
 * Demonstrates the working PromptBuffer + Claude Code SDK integration
 */

import { demonstrateSDKIntegration } from './src/sdk-integration';

async function main() {
  console.log('🚀 Starting PromptBuffer + Claude Code SDK Integration Demo...\n');

  try {
    await demonstrateSDKIntegration();
    console.log('\n✅ Demo completed successfully!');
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Demo failed:', error);
    process.exit(1);
  }
}

main();