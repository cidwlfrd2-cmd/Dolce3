// Load a local .env file if present. On Railway, variables are injected into
// process.env by the platform and no .env file exists; dotenv does not override
// variables that are already set.
try {
  require('dotenv').config();
} catch (error) {
  // dotenv is optional when variables come from the platform environment.
}

const { REST, Routes } = require('discord.js');
const commands = require('./commands');

const { DISCORD_TOKEN, DISCORD_CLIENT_ID, DISCORD_GUILD_ID } = process.env;
const missing = ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID'].filter((name) => !process.env[name]);
if (missing.length > 0) {
  throw new Error(
    `Missing required environment variable(s): ${missing.join(', ')}. ` +
    'Set them in your Railway service variables or in a local .env file.'
  );
}

const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);

function assertUniqueNames(entries, scope) {
  const names = new Set();
  for (const entry of entries ?? []) {
    if (names.has(entry.name)) {
      throw new Error(`Duplicate slash command name "${scope}${entry.name}".`);
    }
    names.add(entry.name);
  }
}

assertUniqueNames(commands, '/');
for (const command of commands) {
  assertUniqueNames(command.options, `/${command.name} option or subcommand: `);
  for (const subcommand of command.options ?? []) {
    if (subcommand.type === 1) {
      assertUniqueNames(subcommand.options, `/${command.name} ${subcommand.name} option: `);
    }
  }
}

async function deployCommands() {
  if (DISCORD_GUILD_ID) {
    await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body: [] });
    await rest.put(
      Routes.applicationGuildCommands(DISCORD_CLIENT_ID, DISCORD_GUILD_ID),
      { body: commands },
    );
  } else {
    await rest.put(Routes.applicationCommands(DISCORD_CLIENT_ID), { body: commands });
  }
}

deployCommands()
  .then(() => console.log(
    `Registered ${commands.length} unique commands ${DISCORD_GUILD_ID ? 'in the development server only' : 'globally'}.`,
  ))
  .catch((error) => {
    console.error('Could not register slash commands:', error);
    process.exitCode = 1;
  });