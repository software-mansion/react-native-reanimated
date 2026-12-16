require 'json'
require 'open3'
require 'yaml'

def main
  pr = JSON.parse(File.read(ENV.fetch('GITHUB_EVENT_PATH'))).fetch('pull_request')
  filters = YAML.safe_load(ENV.fetch('FILTERS'))
  live = fetch_pull_request(pr.fetch('number'))
  message = File.open(ENV.fetch('GITHUB_OUTPUT'), 'a') do |output|
    write_stack_outputs(pr, live, filters, output) do |base, head|
      api("repos/{owner}/{repo}/compare/#{base}...#{head}?per_page=1")
    end
  end
  File.open(ENV.fetch('GITHUB_STEP_SUMMARY'), 'a') do |summary|
    summary.puts message, ''
  end
end

def fetch_pull_request(number)
  query = <<~GRAPHQL
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
          labels(first: 100) {
            nodes { name }
            pageInfo { hasNextPage }
          }
          stack {
            baseRefName
            size
            entries(first: 100) {
              nodes { position pullRequest { number state isDraft baseRefOid headRefOid changedFiles } }
            }
          }
        }
      }
    }
  GRAPHQL
  result = api('graphql', '-f', "query=#{query}", '-F', 'owner={owner}', '-F', 'name={repo}',
               '-F', "number=#{number}")
  result.fetch('data').fetch('repository').fetch('pullRequest')
end

def write_stack_outputs(pr, live, filters, output, &compare)
  stack = live.fetch('stack')
  unless stack
    raise 'Stack disappeared during CI' if pr['stack']

    base = pr.fetch('base').fetch('ref')
    return 'Using the PR diff.' if base == 'main' || base.end_with?('-stable')

    output.puts 'target-branch=main'
    filters.each_key { |name| output.puts "#{name}=true" }
    return 'This PR may be waiting to join a stack. Running all checks.'
  end

  output.puts "target-branch=#{stack.fetch('baseRefName')}"
  labels = live.fetch('labels')
  raise 'Incomplete label list' if labels.fetch('pageInfo').fetch('hasNextPage')

  override = labels.fetch('nodes').any? { |label| label.fetch('name').casecmp?('full-ci-override') }
  checks, message, deferred_to = select_checks(pr, stack, filters, override: override, &compare)
  output.puts "deferred-to=#{deferred_to}" if deferred_to
  checks.each { |name, run| output.puts "#{name}=#{run}" }
  message
end

def select_checks(pr, stack, filters, override: false, &compare)
  entries = stack.fetch('entries').fetch('nodes').sort_by { |entry| entry.fetch('position') }
  raise 'Incomplete stack' unless entries.map { |e| e.fetch('position') } == (1..stack.fetch('size')).to_a

  members = entries.map { |entry| entry.fetch('pullRequest') }
  members = members.drop_while { |member| member.fetch('state') == 'MERGED' }
  index = members.index { |member| member.fetch('number') == pr.fetch('number') }
  current = index && members[index]
  unless current && current.fetch('headRefOid') == pr.fetch('head').fetch('sha') &&
         current.fetch('baseRefOid') == pr.fetch('base').fetch('sha')
    raise 'Stack changed during CI'
  end

  tip = members.rindex do |member|
    member.fetch('state') == 'OPEN' && !member.fetch('isDraft')
  end
  target = members[tip] if tip && tip > index
  if target && !override && synchronized?(members[index..tip], &compare)
    number = target.fetch('number')
    message = "Checks deferred to PR #{number}. This run does not verify that PR's result. " \
              "Before merging here, apply `full-ci-override` and verify the checks on this revision."
    return [filters.transform_values { false }, message, number]
  end

  layers = members.take(index + 1)
  layers.each_cons(2) do |parent, child|
    raise 'Stack branches changed' unless parent.fetch('headRefOid') == child.fetch('baseRefOid')
  end

  paths = layers.each_with_index.flat_map do |member, position|
    base = member.fetch('baseRefOid')
    raise 'PR exceeds the comparison file limit' if member.fetch('changedFiles') > 300

    comparison = compare.call(base, member.fetch('headRefOid'))
    if position.positive? && comparison.fetch('merge_base_commit').fetch('sha') != base
      raise 'Stack branches are out of sync'
    end

    files = comparison.fetch('files')
    raise 'Incomplete file list' unless files.size == member.fetch('changedFiles')

    files.flat_map { |file| [file.fetch('filename'), file['previous_filename']].compact }
  end.uniq

  checks = filters.to_h do |name, patterns|
    run = patterns.any? do |pattern|
      glob = pattern.sub(%r{/\*\*\z}, '/**/*')
      paths.any? { |path| File.fnmatch?(glob, path, File::FNM_PATHNAME | File::FNM_DOTMATCH) }
    end
    [name, run]
  end

  message = if target.nil?
              'Running checks selected across the stack.'
            elsif override
              'The `full-ci-override` label enables checks selected up to this PR.'
            else
              'The stack is out of sync. Running checks through this PR.'
            end
  [checks, message]
end

def synchronized?(layers)
  layers.each_cons(2).all? do |parent, child|
    base = parent.fetch('headRefOid')
    next false unless child.fetch('baseRefOid') == base

    comparison = yield base, child.fetch('headRefOid')
    comparison.fetch('merge_base_commit').fetch('sha') == base
  end
end

def api(*args, capture: Open3.method(:capture2))
  2.times do |attempt|
    sleep 1 if attempt.positive?
    stdout, status = capture.call('gh', 'api', *args)
    return JSON.parse(stdout) if status.success?
  end
  raise 'GitHub API request failed'
end

main if __FILE__ == $PROGRAM_NAME
