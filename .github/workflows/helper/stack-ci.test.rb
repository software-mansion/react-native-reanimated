require 'minitest/autorun'
require 'stringio'
require_relative 'stack-ci'

class StackCITest < Minitest::Test
  def setup
    workflow = File.read(File.join(__dir__, '..', 'ci.yml'))
    config = YAML.safe_load(workflow, aliases: true)
    @dispatcher = config
    @override = YAML.safe_load(File.read(File.join(__dir__, '..', 'ci-override.yml')))
    @concurrency = config.fetch('concurrency')
    jobs = config.fetch('jobs')
    @changes = jobs.fetch('changes')
    @required = jobs.fetch('required')
    @docs = jobs.fetch('docs-build')
    @dispatched = jobs.values.select { |job| job.key?('uses') }
    @env = @changes.fetch('steps').find { |step| step['id'] == 'stack' }.fetch('env')
    @filters = YAML.safe_load(@env.fetch('FILTERS'))
    nodes = (1..3).map do |position|
      member = {
        'number' => position, 'state' => 'OPEN', 'isDraft' => false,
        'baseRefOid' => "sha#{position - 1}", 'headRefOid' => "sha#{position}", 'changedFiles' => 1
      }
      { 'position' => position, 'pullRequest' => member }
    end
    @stack = { 'baseRefName' => 'main', 'size' => 3, 'entries' => { 'nodes' => nodes.reverse } }
    @files = {
      1 => [{ 'filename' => 'packages/react-native-worklets/android/src/a.kt' }],
      2 => [{ 'filename' => 'gone', 'previous_filename' => 'docs/docs-reanimated/.hidden/a.md' }],
      3 => [{ 'filename' => '.github/workflows/apple-validation.yml' }]
    }
  end

  def test_tip_combines_all_layers_once
    checks, = select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) }
    assert_equal %w[android-validation apple-validation docs-build example-android-build-check runtime-tests-android],
                 checks.select { |_, run| run }.keys.sort
  end

  def test_intermediate_defers_every_dispatcher_check
    checks, message = select_checks(pr(2), @stack, @filters) { |base, head| comparison(base, head) }
    assert_equal @filters.transform_values { false }, checks
    assert_includes message, 'full-ci-override'
  end

  def test_stale_child_base_keeps_validation_on_the_lower_pr
    @stack['entries']['nodes'].first['pullRequest']['baseRefOid'] = 'old'
    checks, _, deferred_to = select_checks(pr(2), @stack, @filters) { |base, head| comparison(base, head) }
    assert_nil deferred_to
    assert checks.fetch('android-validation')
    assert checks.fetch('docs-build')
    refute checks.fetch('apple-validation')
  end

  def test_every_descendant_must_contain_the_previous_revision
    %w[sha2 sha3].each do |stale_head|
      checks, _, deferred_to = select_checks(pr(1), @stack, @filters) do |base, head|
        result = comparison(base, head)
        result['merge_base_commit']['sha'] = 'old' if head == stale_head
        result
      end
      assert_nil deferred_to
      assert checks.fetch('android-validation')
      refute checks.fetch('docs-build')
    end
  end

  def test_comparison_error_prevents_deferral
    output = StringIO.new
    assert_raises(RuntimeError) { write_stack_outputs(pr(1), live_pr, @filters, output) { raise 'failure' } }
    refute_includes output.string, 'deferred-to='
  end

  def test_synchronized_stack_defers_to_the_highest_ready_pr
    _, _, deferred_to = select_checks(pr(1), @stack, @filters) { |base, head| comparison(base, head) }
    assert_equal 3, deferred_to
  end

  def test_tip_and_override_inherit_every_dispatcher_check
    @files[1] = [{ 'filename' => '.github/workflows/ci.yml' }]
    [[pr(3), false], [pr(2), true]].each do |request, override|
      checks, = select_checks(request, @stack, @filters, override: override) { |base, head| comparison(base, head) }
      assert_equal @filters.transform_values { true }, checks
    end
  end

  def test_override_includes_ancestors_but_no_later_layers
    @files[2] = [{ 'filename' => '.github/workflows/example-ios-build-check.yml' }]
    @files.delete(3)
    checks, = select_checks(pr(2), @stack, @filters, override: true) { |base, head| comparison(base, head) }
    assert checks.fetch('example-ios-build-check')
    assert checks.fetch('android-validation')
    refute checks.fetch('docs-build')
  end

  def test_reruns_do_not_cancel_active_validation
    assert_includes @concurrency.fetch('cancel-in-progress'), 'github.run_attempt == 1'
  end

  def test_skipped_aggregate_has_a_static_name_and_isolated_label_events
    assert_equal 'Required checks', @required.fetch('name')
    refute_includes @dispatcher.fetch(true).fetch('pull_request').fetch('types'), 'labeled'
    assert_equal ['labeled'], @override.fetch(true).fetch('pull_request').fetch('types')
    rerun = @override.fetch('jobs').fetch('rerun')
    assert_equal false, rerun.fetch('concurrency').fetch('cancel-in-progress')
    assert_equal @dispatcher.fetch('name') + '-${{ github.event.pull_request.number }}',
                 rerun.fetch('concurrency').fetch('group')
    assert_includes rerun.fetch('if'), "github.event.label.name == 'full-ci-override'"
  end

  def test_override_reruns_only_the_latest_matching_pr_and_revision
    result = run_override('abc')
    assert_includes result, 'POST repos/example/repo/actions/runs/42/rerun'
    refute_includes run_override('stale'), 'POST'
    refute_includes run_override('abc', 'other'), 'POST'
  end

  def test_waiting_override_does_not_rerun_a_closed_or_draft_pr
    refute_includes run_override('abc', state: 'closed'), 'POST'
    refute_includes run_override('abc', draft: true), 'POST'
  end

  def test_unlinked_feature_branch_runs_all_checks_before_stack_creation
    output = StringIO.new
    request = pr(2)
    request.fetch('base')['ref'] = 'another-pr'
    write_stack_outputs(request, { 'stack' => nil }, @filters, output)
    assert_includes output.string.lines, "target-branch=main\n"
    @filters.each_key { |name| assert_includes output.string.lines, "#{name}=true\n" }
  end

  def test_standalone_pr_preserves_ordinary_path_filtering
    %w[main 4.7-stable worklets-0.13-stable].each do |base|
      output = StringIO.new
      request = pr(1)
      request.fetch('base')['ref'] = base
      write_stack_outputs(request, { 'stack' => nil }, @filters, output)
      assert_empty output.string
    end
  end

  def test_api_retries_once_after_a_transient_error
    responses = [['', false], ['{}', true]]
    capture = lambda do |*|
      body, success = responses.shift
      [body, Struct.new(:success?).new(success)]
    end
    assert_equal({}, api('graphql', capture: capture))
    assert_empty responses
  end

  def test_rerun_honors_override_added_after_the_event
    output = StringIO.new
    write_stack_outputs(pr(2), live_pr('Full-CI-Override'), @filters, output) { |base, head| comparison(base, head) }
    assert_includes output.string.lines, "android-validation=true\n"
    refute_includes output.string, 'deferred-to='
  end

  def test_rerun_after_override_removal_reports_deferral_instead_of_success
    output = StringIO.new
    write_stack_outputs(pr(2, 'full-ci-override'), live_pr, @filters, output) { |base, head| comparison(base, head) }
    assert_includes output.string.lines, "deferred-to=3\n"
    assert_includes @changes.fetch('outputs').fetch('deferred-to'), 'steps.stack.outputs.deferred-to'
    assert_includes @required.fetch('if'), "!(needs.changes.result == 'success' && needs.changes.outputs.deferred-to)"
  end

  def test_truncated_labels_cannot_silently_disable_override
    live = live_pr
    live['labels']['pageInfo']['hasNextPage'] = true
    assert_raises(RuntimeError) { write_stack_outputs(pr(2), live, @filters, StringIO.new) }
  end

  def test_reverted_paths_still_count
    @files[2] = @files.fetch(1)
    @files[3] = [{ 'filename' => 'unrelated' }]
    checks, = select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) }
    assert checks.fetch('android-validation')
  end

  def test_ineligible_tip_does_not_receive_deferred_checks
    [{ 'state' => 'CLOSED' }, { 'isDraft' => true }].each do |change|
      @stack['entries']['nodes'].first['pullRequest'].merge!({ 'state' => 'OPEN' }, change)
      checks, = select_checks(pr(2), @stack, @filters) { |base, head| comparison(base, head) }
      assert checks.fetch('android-validation')
      assert checks.fetch('docs-build')
      _, message = select_checks(pr(1), @stack, @filters) { |base, head| comparison(base, head) }
      assert_includes message, 'PR 2'
    end
  end

  def test_ready_tip_inherits_changes_from_a_draft_middle_layer
    @stack['entries']['nodes'].fetch(1)['pullRequest']['isDraft'] = true
    _, _, deferred_to = select_checks(pr(1), @stack, @filters) { |base, head| comparison(base, head) }
    assert_equal 3, deferred_to

    checks, = select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) }
    assert checks.fetch('android-validation')
    assert checks.fetch('docs-build')
    assert checks.fetch('apple-validation')
  end

  def test_merged_prefix_is_excluded
    @stack['entries']['nodes'].last['pullRequest']['state'] = 'MERGED'
    @files.delete(1)
    checks, = select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) }
    refute checks.fetch('android-validation')
    assert checks.fetch('docs-build')
  end

  def test_ancestor_changed_without_changing_file_count
    @stack['entries']['nodes'].last['pullRequest']['headRefOid'] = 'replacement'
    assert_raises(RuntimeError) { select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) } }
  end

  def test_unsynchronized_layers_fail_even_if_live_refs_agree
    assert_raises(RuntimeError) do
      select_checks(pr(3), @stack, @filters) do |base, head|
        comparison(base, head).merge('merge_base_commit' => { 'sha' => 'older' })
      end
    end
  end

  def test_opened_event_without_stack_uses_live_target_for_inherited_docs
    request = pr(3)
    request.fetch('base')['ref'] = 'parent'
    output = StringIO.new
    write_stack_outputs(request, live_pr, @filters, output) { |base, head| comparison(base, head) }
    assert_includes output.string.lines, "target-branch=main\n"
    assert_includes output.string.lines, "docs-build=true\n"
  end

  def test_comparison_failure_preserves_the_live_target_for_fallback
    output = StringIO.new
    assert_raises(RuntimeError) { write_stack_outputs(pr(3), live_pr, @filters, output) { raise 'failure' } }
    assert_equal "target-branch=main\n", output.string
  end

  def test_unknown_target_enables_docs_safeguards
    target = @changes.fetch('outputs').fetch('target-branch').split.join(' ')
    assert_includes target, "steps.stack.outputs.target-branch || github.event.pull_request.stack.base.ref || " \
                            "((steps.stack.outcome == 'success' || endsWith(github.base_ref, '-stable')) && github.base_ref) || " \
                            "(github.event_name == 'pull_request' && 'main')"
    assert_includes @docs.fetch('if'), "(needs.changes.outputs.target-branch || github.event.pull_request.stack.base.ref || 'main') == 'main'"
    assert_includes @docs.fetch('with').fetch('target-branch'), "needs.changes.outputs.target-branch || (github.event_name == 'pull_request' && 'main')"
  end

  def test_docs_safeguards_use_the_stack_target
    workflow = YAML.safe_load(File.read(File.join(__dir__, '../docs-build.yml')))
    steps = workflow.fetch('jobs').fetch('docs-build').fetch('steps')
    build = steps.find { |step| step.fetch('uses', '').end_with?('/actions/docs-build') }
    assert_includes build.fetch('with').fetch('TARGET_BRANCH'), 'inputs.target-branch'
    action = YAML.safe_load(File.read(File.join(__dir__, '../../actions/docs-build/action.yml')))
    targets = action.fetch('runs').fetch('steps').filter_map { |step| step.dig('env', 'TARGET_BRANCH') }
    assert_equal 2, targets.size
    targets.each do |expression|
      assert_includes expression, 'inputs.TARGET_BRANCH || github.event.pull_request.stack.base.ref || github.base_ref'
      assert_includes expression, 'github.event.merge_group.base_ref || github.ref_name'
    end
  end

  def test_tip_exceeding_github_file_limit_fails_the_gate
    @stack['entries']['nodes'].first['pullRequest']['changedFiles'] = 301
    assert_raises(RuntimeError) { select_checks(pr(3), @stack, @filters) { |base, head| comparison(base, head) } }
  end

  def test_incomplete_or_stale_data_fails_the_gate
    assert_raises(RuntimeError) { select_checks(pr(3), @stack, @filters) { { 'files' => [] } } }
    assert_raises(RuntimeError) { select_checks(pr(2).merge('head' => { 'sha' => 'old' }), @stack, @filters) }
    stale_base = pr(3).merge('base' => { 'sha' => 'old' })
    assert_raises(RuntimeError) { select_checks(stale_base, @stack, @filters) }
    @stack['size'] = 4
    assert_raises(RuntimeError) { select_checks(pr(1), @stack, @filters) }
  end

  def test_dispatcher_filters_use_globs_supported_by_both_matchers
    @filters.each do |name, patterns|
      assert_kind_of Array, patterns, name
      unsupported = patterns.reject do |pattern|
        pattern.is_a?(String) && pattern.match?(%r{\A[\w./* -]+\z}) && pattern != '**' &&
          pattern.split('/').all? { |part| part == '**' || !part.include?('**') }
      end
      assert_empty unsupported, "#{name} must use globs shared by paths-filter and File.fnmatch?"
    end
  end

  def test_every_dispatched_job_uses_a_stack_aware_filter
    @dispatched.each do |job|
      name = job.fetch('if')[/needs\.changes\.outputs\.([\w-]+) == 'true'/, 1]
      assert @filters.key?(name), job.fetch('uses')
      expression = @changes.fetch('outputs').fetch(name)
      assert_includes expression, "steps.stack.outputs.#{name} || steps.filter.outputs.#{name}"
    end
  end

  def run_override(sha, label = 'full-ci-override', state: 'open', draft: false)
    script = @override.fetch('jobs').fetch('rerun').fetch('steps').first.fetch('run')
    fixture = <<~'BASH'
      gh() {
        case "$2" in
          */pulls/*) echo "$LIVE_PR" ;;
          */runs?event=pull_request\&head_sha=abc\&*)
            echo '{"workflow_runs":[{"id":42,"pull_requests":[{"number":1}]},{"id":43,"pull_requests":[{"number":2}]},{"id":41,"pull_requests":[{"number":1}]}]}' ;;
          --method) echo "$3 $4" ;;
          *) return 1 ;;
        esac
      }
    BASH
    live = { state: state, draft: draft, head: { sha: 'abc' }, labels: [{ name: label }] }
    env = { 'GITHUB_REPOSITORY' => 'example/repo', 'PR' => '1', 'HEAD_SHA' => sha, 'LIVE_PR' => JSON.generate(live) }
    output, status = Open3.capture2(env, 'bash', '-eo', 'pipefail', '-c', fixture + script)
    assert status.success?, output
    output
  end

  def pr(number, label = 'other')
    {
      'number' => number, 'labels' => [{ 'name' => label }],
      'head' => { 'sha' => "sha#{number}" }, 'base' => { 'sha' => "sha#{number - 1}" }
    }
  end

  def live_pr(*labels)
    {
      'stack' => @stack,
      'labels' => { 'nodes' => labels.map { |name| { 'name' => name } }, 'pageInfo' => { 'hasNextPage' => false } }
    }
  end

  def comparison(base, head)
    number = head.delete_prefix('sha').to_i
    assert_equal "sha#{number - 1}", base
    { 'merge_base_commit' => { 'sha' => base }, 'files' => @files.fetch(number) }
  end
end
