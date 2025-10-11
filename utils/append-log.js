#!/usr/bin/env node

// Usage: 
//   append-log <file_path> '{"message":"test","role":"agent"}'
//   append-log <file_path> key=value key2=value2 ...
// Appends timestamped JSONL entry to specified file

const fs = require('fs');
const path = require('path');

if (process.argv.length < 4) {
    console.error('Usage: append-log file_path json_string OR file_path key=value ...');
    process.exit(1);
}

const filePath = process.argv[2];
const args = process.argv.slice(3);

// Generate timestamp (local time)
const timestamp = new Date().toLocaleString('sv-SE'); // YYYY-MM-DD HH:MM:SS format

// Create directory if it doesn't exist
const dir = path.dirname(filePath);
if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

let logEntry;

// Check if first argument looks like JSON
if (args[0].startsWith('{') && args[0].endsWith('}')) {
    // JSON string mode
    try {
        const jsonData = JSON.parse(args[0]);
        logEntry = { timestamp, ...jsonData };
    } catch (error) {
        console.error('Invalid JSON:', error.message);
        process.exit(1);
    }
} else {
    // Key-value mode
    logEntry = { timestamp };
    for (const arg of args) {
        if (arg.includes('=')) {
            const [key, ...valueParts] = arg.split('=');
            const value = valueParts.join('='); // Handle values with = in them
            logEntry[key] = value;
        }
    }
}

// Append to file
try {
    fs.appendFileSync(filePath, JSON.stringify(logEntry) + '\n');
} catch (error) {
    console.error('Error writing to file:', error.message);
    process.exit(1);
}