require 'json'
require 'open3'
require 'yaml'

def main
  pr = JSON.parse(File.read(ENV.fetch('GITHUB_EVENT_PATH'))).fetch('pull_request')
  filters = YAML.safe_load(ENV.fetch('FILTERS'))
  stack = fetch_stack(pr.fetch('number'))
  return if stack.nil? && !pr['stack']
  raise 'Stack disappeared during CI' unless stack

  message = File.open(ENV.fetch('GITHUB_OUTPUT'), 'a') do |output|
    write_stack_outputs(pr, stack, filters, output) do |base, head|
      api("repos/{owner}/{repo}/compare/#{base}...#{head}?per_page=1")
    end
  end
  File.open(ENV.fetch('GITHUB_STEP_SUMMARY'), 'a') do |summary|
    summary.puts message, ''
  end
end

def fetch_stack(number)
  query = <<~GRAPHQL
    query($owner: String!, $name: String!, $number: Int!) {
      repository(owner: $owner, name: $name) {
        pullRequest(number: $number) {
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
  result.fetch('data').fetch('repository').fetch('pullRequest').fetch('stack')
end

def write_stack_outputs(pr, stack, filters, output, &compare)
  output.puts "target-branch=#{stack.fetch('baseRefName')}"
  checks, message = select_checks(pr, stack, filters, &compare)
  checks.each { |name, run| output.puts "#{name}=#{run}" }
  message
end

def select_checks(pr, stack, filters)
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

  target = members.drop(index + 1).reverse_each.find do |member|
    member.fetch('state') == 'OPEN' && !member.fetch('isDraft')
  end
  override = pr.fetch('labels').any? { |label| label.fetch('name').casecmp?('full-ci-override') }
  if target && !override
    message = "Deferring all path-filtered checks to PR #{target.fetch('number')}. Add `full-ci-override` to run them here."
    return [filters.transform_values { false }, message]
  end

  layers = members.take(index + 1)
  layers.each_cons(2) do |parent, child|
    raise 'Stack branches changed' unless parent.fetch('headRefOid') == child.fetch('baseRefOid')
  end

  paths = layers.each_with_index.flat_map do |member, position|
    base = member.fetch('baseRefOid')
    raise 'PR exceeds the comparison file limit' if member.fetch('changedFiles') > 300

    comparison = yield base, member.fetch('headRefOid')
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
            else
              'The `full-ci-override` label enables checks selected up to this PR.'
            end
  [checks, message]
end

def api(*args)
  stdout, status = Open3.capture2('gh', 'api', *args)
  raise 'GitHub API request failed' unless status.success?

  JSON.parse(stdout)
end

main if __FILE__ == $PROGRAM_NAME
