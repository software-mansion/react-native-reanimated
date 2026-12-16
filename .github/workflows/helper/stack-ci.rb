require 'json'
require 'open3'
require 'yaml'

STACK_CHECKS = %w[
  android-validation apple-validation docs-build
  example-android-build-check example-ios-build-check example-next-build-check-and-test
  runtime-tests-android runtime-tests-ios-argent
].freeze

def main
  pr = JSON.parse(File.read(ENV.fetch('GITHUB_EVENT_PATH'))).fetch('pull_request')
  filters = YAML.safe_load(ENV.fetch('FILTERS'))
  local = JSON.parse(ENV.fetch('LOCAL_CHECKS'))
  stack = fetch_stack(pr.fetch('number'))
  return if stack.nil? && !pr['stack']
  raise 'Stack disappeared during CI' unless stack

  checks, message = select_checks(pr, stack, filters, local) { |number| changed_files(number) }
  File.open(ENV.fetch('GITHUB_STEP_SUMMARY'), 'a') do |summary|
    summary.puts message, ''
  end
  File.open(ENV.fetch('GITHUB_OUTPUT'), 'a') do |output|
    checks.each { |name, run| output.puts "#{name}=#{run}" }
  end
end

def fetch_stack(number)
  query = <<~GRAPHQL
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          stack {
            size
            entries(first: 100) {
              nodes { position pullRequest { number headRefOid changedFiles } }
            }
          }
        }
      }
    }
  GRAPHQL
  result = api('graphql', '-f', "query=#{query}", '-F', 'owner={owner}', '-F', 'name={repo}',
               '-F', "number=#{number}")
  result.fetch('data').fetch('repository').fetch('pullRequest').fetch('stack')
end

def select_checks(pr, stack, filters, local)
  entries = stack.fetch('entries').fetch('nodes').sort_by { |entry| entry.fetch('position') }
  raise 'Incomplete stack' unless entries.map { |e| e.fetch('position') } == (1..stack.fetch('size')).to_a

  members = entries.map { |entry| entry.fetch('pullRequest') }
  index = members.index { |member| member.fetch('number') == pr.fetch('number') }
  raise 'Stack changed during CI' unless index && members[index].fetch('headRefOid') == pr.fetch('head').fetch('sha')

  raise 'PR exceeds the file listing limit' if members[index].fetch('changedFiles') > 3000

  tip = index == members.length - 1
  override = pr.fetch('labels').any? { |label| label.fetch('name').casecmp?('full-ci-override') }
  unless tip || override
    message = "Deferring builds and runtime tests to PR #{members.last.fetch('number')}. Add `full-ci-override` to run them here."
    return [STACK_CHECKS.to_h { |name| [name, false] }, message]
  end

  paths = members.take(index).flat_map do |member|
    files = yield member.fetch('number')
    raise 'Incomplete file list' unless files.size == member.fetch('changedFiles')

    files.flat_map { |file| [file.fetch('filename'), file['previous_filename']].compact }
  end.uniq

  checks = STACK_CHECKS.to_h do |name|
    run = local.fetch(name) == 'true' || filters.fetch(name).any? do |pattern|
      glob = pattern.sub(%r{/\*\*\z}, '/**/*')
      paths.any? { |path| File.fnmatch?(glob, path, File::FNM_PATHNAME | File::FNM_DOTMATCH) }
    end
    [name, run]
  end

  message = if tip
              'Running builds and runtime tests selected across the stack.'
            else
              'The `full-ci-override` label enables builds and runtime tests selected up to this PR.'
            end
  [checks, message]
end

def changed_files(number)
  api('--paginate', '--slurp', "repos/{owner}/{repo}/pulls/#{number}/files?per_page=100").flatten(1)
end

def api(*args)
  stdout, status = Open3.capture2('gh', 'api', *args)
  raise 'GitHub API request failed' unless status.success?

  JSON.parse(stdout)
end

main if __FILE__ == $PROGRAM_NAME
